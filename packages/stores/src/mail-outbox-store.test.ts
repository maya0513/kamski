import { describe, expect, it, vi } from "vite-plus/test";
import {
  assertMailOutboxStore,
  createMemoryMailOutboxStore,
  defineMailOutboxPolicy,
  mailOutboxRetryDelayMs,
  relayMailOutbox,
  type MailOutboxMessage,
  type MailOutboxPolicy,
} from "./mail-outbox-store.ts";
import { defineDeferredMailOutboxStore } from "./mail-outbox-store-deferred.ts";

const policy: MailOutboxPolicy = {
  backoffBaseMs: 1000,
  backoffMaxMs: 10_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 5000,
  maxAttempts: 3,
};

async function failingSend(): Promise<void> {
  throw "smtp unavailable";
}

function message(key: string): MailOutboxMessage {
  return {
    body: `body-${key}`,
    idempotencyKey: key,
    recipient: "mina@example.com",
    subject: "Hello",
  };
}

describe("mail outbox declaration", () => {
  it("rejects a store that does not declare atomic claiming", () => {
    const store = createMemoryMailOutboxStore();
    expect(assertMailOutboxStore(store)).toBe(store);
    expect(store.atomicity).toBe("single-process");
    for (const value of [
      null,
      "store",
      { ...store, atomicity: undefined },
      { ...store, atomicity: "best-effort" },
      { ...store, claimDue: undefined },
    ]) {
      expect(() => assertMailOutboxStore(value)).toThrow("cannot claim atomically");
    }
  });

  it("validates and freezes the policy", () => {
    expect(defineMailOutboxPolicy(policy)).toEqual(policy);
    expect(Object.isFrozen(defineMailOutboxPolicy(policy))).toBe(true);
    expect(() => defineMailOutboxPolicy({ ...policy, maxAttempts: 0 })).toThrow("maxAttempts");
    expect(() => defineMailOutboxPolicy({ ...policy, leaseMs: 1.5 })).toThrow("leaseMs");
    expect(() => defineMailOutboxPolicy({ ...policy, backoffBaseMs: 0 })).toThrow("backoffBaseMs");
    expect(() => defineMailOutboxPolicy({ ...policy, backoffMaxMs: 0 })).toThrow("backoffMaxMs");
    expect(() => defineMailOutboxPolicy({ ...policy, backoffMaxMs: 999 })).toThrow(
      "at least backoffBaseMs",
    );
    expect(() => defineMailOutboxPolicy({ ...policy, bodyRetention: "forever" as never })).toThrow(
      "bodyRetention",
    );
    expect(mailOutboxRetryDelayMs(policy, 1)).toBe(1000);
    expect(mailOutboxRetryDelayMs(policy, 2)).toBe(2000);
    expect(mailOutboxRetryDelayMs(policy, 10)).toBe(10_000);
    expect(() => mailOutboxRetryDelayMs(policy, 0)).toThrow("attempts");
  });
});

describe("memory mail outbox store", () => {
  it("inserts once per idempotency key and lists entries", async () => {
    const store = createMemoryMailOutboxStore({ maxEntries: 2 });
    const inserted = await store.insertIfAbsent(message("a"), 100);
    expect(inserted.kind).toBe("inserted");
    expect(await store.insertIfAbsent(message("a"), 200)).toEqual({
      id: inserted.id,
      kind: "duplicate",
      status: "pending",
    });
    await store.insertIfAbsent(message("b"), 100);
    await expect(store.insertIfAbsent(message("c"), 100)).rejects.toThrow("is full at 2");
    expect(await store.insertIfAbsent(message("a"), 300)).toMatchObject({ kind: "duplicate" });
    const entries = await store.list();
    expect(entries.map((entry) => entry.idempotencyKey)).toEqual(["a", "b"]);
    expect(entries[0]).toMatchObject({
      attempts: 0,
      body: "body-a",
      createdAt: 100,
      lastError: null,
      leaseExpiresAt: null,
      nextAttemptAt: 100,
      sentAt: null,
      status: "pending",
    });
    expect(() => createMemoryMailOutboxStore({ maxEntries: 0 })).toThrow("maxEntries");
  });

  it("rejects malformed messages and times", async () => {
    const store = createMemoryMailOutboxStore();
    for (const field of ["body", "idempotencyKey", "recipient", "subject"] as const) {
      await expect(store.insertIfAbsent({ ...message("a"), [field]: "" }, 0)).rejects.toThrow(
        field,
      );
    }
    await expect(
      store.insertIfAbsent({ ...message("a"), idempotencyKey: "x".repeat(513) }, 0),
    ).rejects.toThrow("512");
    await expect(store.insertIfAbsent(message("a"), -1)).rejects.toThrow("timestamp");
    await expect(store.claimDue(0, 0, 1000)).rejects.toThrow("claim limit");
    await expect(store.claimDue(0, 1, 0)).rejects.toThrow("claim leaseMs");
    await expect(store.cancelPending("a", true, 1.5)).rejects.toThrow("timestamp");
    await expect(store.completeClaim("a", "lease", { kind: "sent" }, true, -1)).rejects.toThrow(
      "timestamp",
    );
    await expect(store.requeue("a", -1)).rejects.toThrow("timestamp");
  });

  it("claims due entries under a lease and completes only for the lease holder", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 100);
    await store.insertIfAbsent(message("b"), 100);
    expect(await store.claimDue(99, 10, 5000)).toEqual({ claimed: [], corrupt: [] });
    const { claimed: first } = await store.claimDue(100, 1, 5000);
    expect(first).toHaveLength(1);
    expect(first[0]?.entry).toMatchObject({
      attempts: 1,
      idempotencyKey: "a",
      leaseExpiresAt: 5100,
    });
    const { claimed: second } = await store.claimDue(100, 10, 5000);
    expect(second.map((claimed) => claimed.entry.idempotencyKey)).toEqual(["b"]);
    expect(await store.claimDue(100, 10, 5000)).toEqual({ claimed: [], corrupt: [] });
    const claimedA = first[0] as NonNullable<(typeof first)[0]>;
    expect(
      await store.completeClaim(claimedA.entry.id, "wrong-lease", { kind: "sent" }, true, 200),
    ).toBe(false);
    expect(
      await store.completeClaim("missing", claimedA.leaseToken, { kind: "sent" }, true, 200),
    ).toBe(false);
    expect(
      await store.completeClaim(
        claimedA.entry.id,
        claimedA.leaseToken,
        { kind: "sent" },
        true,
        200,
      ),
    ).toBe(true);
    expect(
      await store.completeClaim(
        claimedA.entry.id,
        claimedA.leaseToken,
        { kind: "sent" },
        true,
        200,
      ),
    ).toBe(false);
    const entries = await store.list();
    expect(entries[0]).toMatchObject({ body: null, sentAt: 200, status: "sent" });
    const { claimed: reclaimed } = await store.claimDue(5100, 10, 5000);
    expect(reclaimed.map((claimed) => claimed.entry.idempotencyKey)).toEqual(["b"]);
    expect(reclaimed[0]?.entry.attempts).toBe(2);
  });
});

describe("memory mail outbox transitions", () => {
  it("records failure, dead letter, cancellation, and requeue transitions", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const [claimed] = (await store.claimDue(0, 1, 1000)).claimed;
    const entry = claimed as NonNullable<typeof claimed>;
    expect(
      await store.completeClaim(
        entry.entry.id,
        entry.leaseToken,
        { error: "smtp down", kind: "failed", nextAttemptAt: 1000 },
        false,
        0,
      ),
    ).toBe(true);
    expect((await store.list())[0]).toMatchObject({
      body: "body-a",
      lastError: "smtp down",
      nextAttemptAt: 1000,
      status: "pending",
    });
    expect(await store.requeue("a", 1000)).toBe(false);
    const [retry] = (await store.claimDue(1000, 1, 1000)).claimed;
    const retryEntry = retry as NonNullable<typeof retry>;
    await store.completeClaim(
      retryEntry.entry.id,
      retryEntry.leaseToken,
      { error: "still down", kind: "failed", nextAttemptAt: null },
      false,
      1000,
    );
    expect((await store.list())[0]).toMatchObject({ body: "body-a", status: "dead" });
    expect(await store.requeue("missing", 2000)).toBe(false);
    expect(await store.requeue("a", 2000)).toBe(true);
    expect((await store.list())[0]).toMatchObject({ nextAttemptAt: 2000, status: "pending" });
    expect(await store.cancelPending("a", false, 2000)).toBe(true);
    expect((await store.list())[0]?.body).toBe("body-a");
    expect(await store.cancelPending("a", true, 2000)).toBe(false);
    expect((await store.list())[0]).toMatchObject({ body: "body-a", status: "cancelled" });
    expect(await store.cancelPending("a", true, 2000)).toBe(false);
    expect(await store.cancelPending("missing", true, 2000)).toBe(false);
    await store.insertIfAbsent(message("b"), 2000);
    expect(await store.cancelPending("b", true, 2000)).toBe(true);
    expect((await store.list())[1]).toMatchObject({ body: null, status: "cancelled" });
  });

  it("does not cancel a leased entry or requeue a dead entry whose body was cleared", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const [claimed] = (await store.claimDue(0, 1, 1000)).claimed;
    expect(await store.cancelPending("a", false, 500)).toBe(false);
    const entry = claimed as NonNullable<typeof claimed>;
    await store.completeClaim(
      entry.entry.id,
      entry.leaseToken,
      { error: "down", kind: "failed", nextAttemptAt: null },
      true,
      500,
    );
    expect(await store.requeue("a", 600)).toBe(false);
    expect(await store.claimDue(600, 1, 1000)).toEqual({ claimed: [], corrupt: [] });
  });

  it("does not claim a pending entry whose body was cleared by a direct completion", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const [claimed] = (await store.claimDue(0, 1, 1000)).claimed;
    const entry = claimed as NonNullable<typeof claimed>;
    await store.completeClaim(
      entry.entry.id,
      entry.leaseToken,
      { error: "down", kind: "failed", nextAttemptAt: 100 },
      true,
      0,
    );
    expect(await store.claimDue(100, 1, 1000)).toEqual({ claimed: [], corrupt: [] });
  });
});

describe("relayMailOutbox", () => {
  it("sends due mail with its idempotency key and clears the body on terminal states", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const send = vi.fn(async () => {});
    expect(await relayMailOutbox(store, send, policy, { now: 0 })).toEqual({
      attempted: 1,
      cancelled: 0,
      corrupt: 0,
      dead: 0,
      failed: 0,
      leaseLost: 0,
      sent: 1,
    });
    expect(send).toHaveBeenCalledWith(message("a"));
    expect((await store.list())[0]).toMatchObject({ attempts: 1, body: null, status: "sent" });
    expect(await relayMailOutbox(store, send, policy, { now: 0 })).toMatchObject({ attempted: 0 });
  });

  it("backs off, dead-letters after the attempt budget, and keeps the body while retrying", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const send = failingSend;
    expect(await relayMailOutbox(store, send, policy, { now: 0 })).toMatchObject({ failed: 1 });
    expect((await store.list())[0]).toMatchObject({
      attempts: 1,
      body: "body-a",
      lastError: "smtp unavailable",
      nextAttemptAt: 1000,
      status: "pending",
    });
    expect(await relayMailOutbox(store, send, policy, { now: 999 })).toMatchObject({
      attempted: 0,
    });
    expect(await relayMailOutbox(store, send, policy, { now: 1000 })).toMatchObject({ failed: 1 });
    expect((await store.list())[0]?.nextAttemptAt).toBe(3000);
    expect(await relayMailOutbox(store, send, policy, { now: 3000 })).toMatchObject({ dead: 1 });
    expect((await store.list())[0]).toMatchObject({
      attempts: 3,
      body: null,
      nextAttemptAt: null,
      status: "dead",
    });
  });

  it("applies each body retention declaration", async () => {
    for (const [bodyRetention, sentBody, deadBody] of [
      ["retain", "body-a", "body-a"],
      ["clear-on-sent", null, "body-a"],
      ["clear-on-terminal", null, null],
    ] as const) {
      const sentStore = createMemoryMailOutboxStore();
      await sentStore.insertIfAbsent(message("a"), 0);
      await relayMailOutbox(sentStore, async () => {}, { ...policy, bodyRetention }, { now: 0 });
      expect((await sentStore.list())[0]?.body).toBe(sentBody);
      const deadStore = createMemoryMailOutboxStore();
      await deadStore.insertIfAbsent(message("a"), 0);
      await relayMailOutbox(
        deadStore,
        async () => {
          throw new Error("down");
        },
        { ...policy, bodyRetention, maxAttempts: 1 },
        { now: 0 },
      );
      expect((await deadStore.list())[0]?.body).toBe(deadBody);
    }
  });

  it("cancels through the guard without sending and records guard failures as attempts", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    await store.insertIfAbsent(message("b"), 0);
    const send = vi.fn(async () => {});
    const result = await relayMailOutbox(store, send, policy, {
      guard: (entry) => {
        if (entry.idempotencyKey === "a") {
          return "cancel";
        }
        throw new Error("guard unavailable");
      },
      now: 0,
    });
    expect(result).toMatchObject({ attempted: 2, cancelled: 1, failed: 1, sent: 0 });
    expect(send).not.toHaveBeenCalled();
    const entries = await store.list();
    expect(entries[0]).toMatchObject({ body: null, status: "cancelled" });
    expect(entries[1]).toMatchObject({ lastError: "guard unavailable", status: "pending" });
  });

  it("reports a lost lease instead of counting the outcome", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const racing = {
      ...store,
      completeClaim: async () => false,
    };
    const result = await relayMailOutbox(racing, async () => {}, policy, { now: 0 });
    expect(result).toMatchObject({ attempted: 1, leaseLost: 1, sent: 0 });
  });

  it("validates the store, time, and limit before claiming", async () => {
    const store = createMemoryMailOutboxStore();
    await expect(
      relayMailOutbox({ ...store, atomicity: "none" } as never, async () => {}, policy),
    ).rejects.toThrow("cannot claim atomically");
    await expect(relayMailOutbox(store, async () => {}, policy, { now: -1 })).rejects.toThrow(
      "timestamp",
    );
    await expect(relayMailOutbox(store, async () => {}, policy, { limit: 0 })).rejects.toThrow(
      "relay limit",
    );
    expect(await relayMailOutbox(store, async () => {}, policy)).toMatchObject({ attempted: 0 });
  });
});

describe("defineDeferredMailOutboxStore", () => {
  it("forwards every operation to the bound store and declares its atomicity", async () => {
    const inner = createMemoryMailOutboxStore();
    const deferred = defineDeferredMailOutboxStore(() => inner, {
      atomicity: "single-process",
      scope: "process",
    });
    deferred.bind(undefined);
    deferred.bind({});
    const { store } = deferred;
    expect(store.atomicity).toBe("single-process");
    const inserted = await store.insertIfAbsent(message("a"), 100);
    expect(inserted.kind).toBe("inserted");
    expect(await store.list()).toHaveLength(1);
    const { claimed } = await store.claimDue(100, 1, 5000);
    expect(claimed).toHaveLength(1);
    const first = claimed[0] as (typeof claimed)[number];
    expect(
      await store.completeClaim(
        first.entry.id,
        first.leaseToken,
        { kind: "failed", error: "x", nextAttemptAt: null },
        false,
        200,
      ),
    ).toBe(true);
    expect(await store.requeue("a", 300)).toBe(true);
    expect(await store.cancelPending("a", true, 400)).toBe(true);
    expect(() =>
      defineDeferredMailOutboxStore(() => inner, {
        atomicity: "best-effort" as never,
        scope: "process",
      }),
    ).toThrow("must declare atomicity");
    expect(() => defineDeferredMailOutboxStore(() => inner, undefined as never)).toThrow(
      "must declare atomicity",
    );
  });
});
