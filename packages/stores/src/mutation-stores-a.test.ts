import { describe, expect, it } from "vite-plus/test";
import {
  createSqlMailOutboxStore,
  type AccountSqlExecutor,
  type AccountSqlStatement,
} from "./account-sql.ts";
import { createSqlPasswordResetStore } from "./password-reset-sql.ts";
import { createMemoryAuthStateStore, defineDeferredAuthStateStore } from "./auth-state-store.ts";
import {
  assertMailOutboxMessage,
  assertMailOutboxStore,
  createMemoryMailOutboxStore,
  defineMailOutboxPolicy,
  relayMailOutbox,
  type MailOutboxStore,
} from "./mail-outbox-store.ts";
import { defineDeferredMailOutboxStore } from "./mail-outbox-store-deferred.ts";
import {
  assertPasswordResetCredentialTable,
  assertPasswordResetStore,
} from "./password-reset-store.ts";

const message = {
  body: "reset link",
  idempotencyKey: "key-1",
  recipient: "mina@example.com",
  subject: "Reset your password",
};
const credentials = {
  epochColumn: "auth_version",
  initialEpoch: 0,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

async function tick(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function gatedExecutor(results: Record<string, unknown>[][] = [[]]) {
  const gate = Promise.withResolvers<undefined>(),
    statements: AccountSqlStatement[][] = [];
  let ensured = false;
  const executor: AccountSqlExecutor = {
    ensure: async () => {
      ensured = true;
      await gate.promise;
    },
    query: async () => results[0] ?? [],
    transact: async (batch) => {
      statements.push(batch);
      return results;
    },
  };
  return { executor, gate, statements, wasEnsured: () => ensured };
}

describe("sql mail outbox validation", () => {
  it("rejects an invalid time in every method", async () => {
    const { executor, gate } = gatedExecutor();
    gate.resolve(undefined);
    const store = createSqlMailOutboxStore(executor, { scope: "host" });
    await expect(store.cancelPending("key-1", false, -1)).rejects.toThrow(
      "mail outbox time must be a non-negative integer",
    );
    await expect(store.claimDue(-1, 1, 1000)).rejects.toThrow("mail outbox time");
    await expect(store.completeClaim("id", "token", { kind: "sent" }, false, -1)).rejects.toThrow(
      "mail outbox time",
    );
    await expect(store.insertIfAbsent(message, -1)).rejects.toThrow("mail outbox time");
    await expect(store.requeue("key-1", -1)).rejects.toThrow("mail outbox time");
  });

  it("rejects invalid claim limits with exact messages", async () => {
    const { executor, gate } = gatedExecutor();
    gate.resolve(undefined);
    const store = createSqlMailOutboxStore(executor, { scope: "host" });
    await expect(store.claimDue(1000, 0, 1000)).rejects.toThrow(
      "mail outbox claim limit must be a positive integer",
    );
    await expect(store.claimDue(1000, 1, 0)).rejects.toThrow(
      "mail outbox claim leaseMs must be a positive integer",
    );
  });

  it("rejects an invalid message on insert", async () => {
    const { executor, gate } = gatedExecutor();
    gate.resolve(undefined);
    const store = createSqlMailOutboxStore(executor, { scope: "host" });
    await expect(store.insertIfAbsent({ ...message, body: "" }, 1000)).rejects.toThrow(
      "mail outbox message body must be a non-empty string",
    );
  });

  it("waits for schema creation before transacting", async () => {
    const calls: ((store: MailOutboxStore) => Promise<unknown>)[] = [
      async (store) => store.cancelPending("key-1", false, 1000),
      async (store) => store.claimDue(1000, 1, 1000),
      async (store) => store.completeClaim("id", "token", { kind: "sent" }, false, 1000),
      async (store) => store.insertIfAbsent(message, 1000),
      async (store) => store.requeue("key-1", 1000),
    ];
    const validRow = {
      attempts: 1,
      body: "reset link",
      createdAt: 1000,
      html: null,
      id: "entry-1",
      idempotencyKey: "key-1",
      lastError: null,
      leaseExpiresAt: null,
      nextAttemptAt: 1000,
      recipient: "mina@example.com",
      sentAt: null,
      status: "pending",
      subject: "Reset your password",
    };
    await Promise.all(
      calls.map(async (call) => {
        const { executor, gate, statements, wasEnsured } = gatedExecutor([[validRow]]);
        const pending = call(createSqlMailOutboxStore(executor, { scope: "host" }));
        await tick();
        expect(wasEnsured()).toBe(true);
        expect(statements).toEqual([]);
        gate.resolve(undefined);
        await pending;
        expect(statements).toHaveLength(1);
      }),
    );
  });
  it("passes the clearBody flag through on cancel", async () => {
    const { executor, gate, statements } = gatedExecutor([[{ id: "entry-1" }]]);
    gate.resolve(undefined);
    const store = createSqlMailOutboxStore(executor, { scope: "host" });
    await expect(store.cancelPending("key-1", false, 1000)).resolves.toBe(true);
    expect(statements[0]?.[0]?.params).toEqual([0, "key-1", 1000]);
    await store.cancelPending("key-1", true, 1000);
    expect(statements[1]?.[0]?.params).toEqual([1, "key-1", 1000]);
  });
});

describe("sql password reset validation", () => {
  const issue = {
    expiresAt: 2000,
    mail: message,
    now: 1000,
    tokenHash: "hash",
    userId: "user-1",
  };

  it("rejects invalid issue and redeem inputs", async () => {
    const { executor, gate } = gatedExecutor();
    gate.resolve(undefined);
    const store = createSqlPasswordResetStore(executor, credentials, { scope: "host" });
    await expect(
      store.issueReplacingPreviousAndEnqueueingMailAtomically({ ...issue, userId: 123 } as never),
    ).rejects.toThrow("password reset userId must be a non-empty string");
    await expect(
      store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now: 1000,
        passwordHash: 123 as never,
        tokenHash: "hash",
      }),
    ).rejects.toThrow("password reset passwordHash must be a non-empty string");
  });

  it("waits for schema creation before transacting", async () => {
    const first = gatedExecutor();
    const pendingIssue = createSqlPasswordResetStore(first.executor, credentials, {
      scope: "host",
    }).issueReplacingPreviousAndEnqueueingMailAtomically(issue);
    await tick();
    expect(first.statements).toEqual([]);
    first.gate.resolve(undefined);
    await pendingIssue;
    expect(first.statements).toHaveLength(1);

    const second = gatedExecutor([[], [], []]);
    const pendingRedeem = createSqlPasswordResetStore(second.executor, credentials, {
      scope: "host",
    }).redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
      now: 1000,
      passwordHash: "pw-hash",
      tokenHash: "hash",
    });
    await tick();
    expect(second.statements).toEqual([]);
    second.gate.resolve(undefined);
    await expect(pendingRedeem).resolves.toEqual({ kind: "invalid" });
  });

  it("binds the redeem claim parameters and names corrupt rows", async () => {
    const { executor, gate, statements } = gatedExecutor([
      [{ user_id: "user-1" }],
      [],
      [{ epoch: "one", userId: "user-1" }],
    ]);
    gate.resolve(undefined);
    const store = createSqlPasswordResetStore(executor, credentials, { scope: "host" });
    await expect(
      store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now: 1000,
        passwordHash: "pw-hash",
        tokenHash: "hash",
      }),
    ).rejects.toThrow(
      'password reset row (userId "user-1") is corrupt: epoch does not match the table schema',
    );
    const claim = statements[0]?.[0]?.params[1];
    expect(statements[0]?.[1]?.params).toEqual([1000, "hash", claim]);
    const corruptUser = gatedExecutor([[{ user_id: "user-1" }], [], [{ epoch: 1, userId: 7 }]]);
    corruptUser.gate.resolve(undefined);
    await expect(
      createSqlPasswordResetStore(corruptUser.executor, credentials, {
        scope: "host",
      }).redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now: 1000,
        passwordHash: "pw-hash",
        tokenHash: "hash",
      }),
    ).rejects.toThrow(
      "password reset row (userId 7) is corrupt: userId does not match the table schema",
    );
  });
});

const fullStore = (): MailOutboxStore => createMemoryMailOutboxStore();

describe("mail outbox declarations", () => {
  it("rejects a function as a store and accepts a transactional store", () => {
    const fn = Object.assign(() => {}, fullStore(), { atomicity: "transactional" as const });
    expect(() => assertMailOutboxStore(fn)).toThrow("mail outbox store must declare atomicity");
    expect(assertMailOutboxStore({ ...fullStore(), atomicity: "transactional" })).toBeDefined();
  });

  it("rejects non-string message fields and accepts the key bound", () => {
    expect(() => {
      assertMailOutboxMessage({ ...message, body: 123 } as never);
    }).toThrow("mail outbox message body must be a non-empty string");
    expect(() => {
      assertMailOutboxMessage({ ...message, idempotencyKey: "k".repeat(512) });
    }).not.toThrow();
    expect(() => {
      assertMailOutboxMessage({ ...message, idempotencyKey: "k".repeat(513) });
    }).toThrow("at most 512 characters");
  });

  it("validates the backoff policy bounds exactly", () => {
    const policy = {
      backoffBaseMs: 1000,
      backoffMaxMs: 1000,
      bodyRetention: "retain" as const,
      leaseMs: 1000,
      maxAttempts: 3,
    };
    expect(defineMailOutboxPolicy(policy)).toEqual(policy);
    expect(() => defineMailOutboxPolicy({ ...policy, backoffMaxMs: 0 })).toThrow(
      "mail outbox policy backoffMaxMs must be a positive integer",
    );
  });

  it("rejects a function as a password reset store and accepts epoch zero", () => {
    const fn = Object.assign(() => {}, {
      atomicity: "transactional",
      issueReplacingPreviousAndEnqueueingMailAtomically: async () => {},
      redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => ({ kind: "invalid" }),
    });
    expect(() => assertPasswordResetStore(fn)).toThrow(
      "password reset store must declare atomicity",
    );
    expect(assertPasswordResetCredentialTable(credentials).initialEpoch).toBe(0);
  });
});

describe("mail outbox relay guard", () => {
  const policy = {
    backoffBaseMs: 1000,
    backoffMaxMs: 1000,
    bodyRetention: "retain" as const,
    leaseMs: 1000,
    maxAttempts: 3,
  };

  it("rejects an invalid relay time before claiming", async () => {
    let claimed = false;
    const store = {
      ...createMemoryMailOutboxStore(),
      claimDue: async () => {
        claimed = true;
        return { claimed: [], corrupt: [] };
      },
    };
    await expect(relayMailOutbox(store, async () => {}, policy, { now: -1 })).rejects.toThrow(
      "mail outbox time must be a non-negative integer",
    );
    expect(claimed).toBe(false);
  });

  it("waits for the guard decision before sending", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message, 1000);
    const gate = Promise.withResolvers<"cancel">(),
      sent: string[] = [];
    const pending = relayMailOutbox(
      store,
      async (mail) => {
        sent.push(mail.idempotencyKey);
      },
      policy,
      { guard: async () => gate.promise, now: 1000 },
    );
    await tick();
    expect(sent).toEqual([]);
    gate.resolve("cancel");
    const result = await pending;
    expect(sent).toEqual([]);
    expect(result.cancelled).toBe(1);
  });

  it("cancels an unclaimed pending entry and one whose lease just expired", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message, 1000);
    await expect(store.cancelPending("key-1", false, 1000)).resolves.toBe(true);

    const leased = createMemoryMailOutboxStore();
    await leased.insertIfAbsent(message, 1000);
    await leased.claimDue(1000, 1, 5000);
    await expect(leased.cancelPending("key-1", false, 5999)).resolves.toBe(false);
    await expect(leased.cancelPending("key-1", false, 6000)).resolves.toBe(true);
  });
});

describe("deferred mail outbox store", () => {
  it("accepts a matching declaration, binds, and forwards results", async () => {
    const inner = createMemoryMailOutboxStore(),
      env = { marker: "env" };
    let seen: unknown;
    const deferred = defineDeferredMailOutboxStore(
      (bound) => {
        seen = bound;
        return inner;
      },
      { atomicity: "single-process", scope: "process" },
    );
    deferred.bind(env);
    await expect(deferred.store.cancelPending("missing", false, 1000)).resolves.toBe(false);
    await deferred.store.insertIfAbsent(message, 1000);
    await expect(deferred.store.cancelPending("key-1", false, 1000)).resolves.toBe(true);
    expect(seen).toBe(env);
  });
});

describe("memory auth state store", () => {
  it("sweeps expired entries before evicting live ones", async () => {
    const store = createMemoryAuthStateStore<string>({ maxEntries: 2 });
    await store.put("live", "live", 3600);
    await store.put("stale", "stale", -1);
    await store.put("next", "next", 3600);
    await expect(store.take("live")).resolves.toBe("live");
    await expect(store.take("next")).resolves.toBe("next");
  });

  it("moves a re-put entry to the newest position", async () => {
    const store = createMemoryAuthStateStore<string>({ maxEntries: 3 });
    await store.put("a", "a1", 3600);
    await store.put("b", "b", 3600);
    await store.put("a", "a2", 3600);
    await store.put("c", "c", 3600);
    await store.put("d", "d", 3600);
    await expect(store.take("a")).resolves.toBe("a2");
    await expect(store.take("b")).resolves.toBeNull();
    await expect(store.take("c")).resolves.toBe("c");
    await expect(store.take("d")).resolves.toBe("d");
  });

  it("waits for the underlying put", async () => {
    const gate = Promise.withResolvers<undefined>(),
      deferred = defineDeferredAuthStateStore<string>(
        () => ({
          scope: "process",
          put: async () => gate.promise,
          take: async () => null,
        }),
        { scope: "process" },
      );
    deferred.bind({});
    let settled = false;
    const pending = deferred.store.put("a", "a", 60).then(() => {
      settled = true;
    });
    await tick();
    expect(settled).toBe(false);
    gate.resolve(undefined);
    await pending;
    expect(settled).toBe(true);
  });
});
