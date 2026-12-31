import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createMemoryAuthStateStore } from "./auth-state-store.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { assertMaxEntries } from "./endpoint-idempotency-store.ts";
import { createSqliteEndpointIdempotencyStore } from "./endpoint-idempotency-store-sqlite.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import { createSqliteJobDedupeStore } from "./job-dedupe-store-sqlite.ts";
import {
  assertMailOutboxClaimOptions,
  createMemoryMailOutboxStore,
  defineMailOutboxPolicy,
  mailOutboxRetryDelayMs,
  relayMailOutbox,
  type MailOutboxPolicy,
} from "./mail-outbox-store.ts";
import { createMemoryObjectStore } from "./object-store.ts";
import { createPageCache } from "./page-cache-store.ts";
import { createD1PageCacheStore } from "./page-cache-store-d1.ts";
import { createKvPageCacheStore } from "./page-cache-store-kv.ts";
import { createSqlitePageCacheStore } from "./page-cache-store-sqlite.ts";
import { assertIssuePasswordResetInput } from "./password-reset-store.ts";
import { createMemoryRateLimitStore } from "./rate-limit-store.ts";
import {
  assertRateLimitOptions,
  consumeRateLimitWindow,
  peekRateLimitWindow,
} from "./rate-limit-window.ts";
import { createMemorySessionStore } from "./session-store.ts";

const SCALE = 4_294_967_296;
const policy: MailOutboxPolicy = {
  backoffBaseMs: 1,
  backoffMaxMs: 10,
  bodyRetention: "retain",
  leaseMs: 10,
  maxAttempts: 5,
};
const failSend = (): never => {
  throw new Error("send failed");
};
const message = (idempotencyKey: string) => ({
  body: "body",
  idempotencyKey,
  recipient: "a@example.com",
  subject: "subject",
});

describe("stores negative bounds", () => {
  it("rejects negative positive-integer bounds", async () => {
    expect(() => createMemoryAuthStateStore({ maxEntries: -1 })).toThrow("positive integer");
    expect(() => assertMaxEntries("store", -1)).toThrow("positive integer");
    expect(() => {
      assertMailOutboxClaimOptions(-1, 10);
    }).toThrow("positive integer");
    expect(() => {
      assertMailOutboxClaimOptions(1, -1);
    }).toThrow("positive integer");
    expect(() => defineMailOutboxPolicy({ ...policy, backoffBaseMs: -1 })).toThrow(
      "positive integer",
    );
    expect(() => mailOutboxRetryDelayMs(policy, -1)).toThrow("positive integer");
    expect(() => createMemoryMailOutboxStore({ maxEntries: -1 })).toThrow("positive integer");
    expect(() => createMemoryObjectStore({ maxEntries: -1 })).toThrow("positive integer");
    expect(() => createPageCache(-1)).toThrow("positive integer");
    expect(() => createPageCache(1, -1)).toThrow("positive integer");
    expect(() => createMemoryRateLimitStore({ maxEntries: -1 })).toThrow("positive integer");
    expect(() => assertRateLimitOptions({ limit: -1, now: 0, windowMs: 1000 })).toThrow(
      "positive integer",
    );
    expect(() => createMemorySessionStore({ maxEntries: -1 })).toThrow("positive integer");
    expect(() =>
      assertIssuePasswordResetInput({
        expiresAt: 99,
        mail: message("reset"),
        now: 100,
        tokenHash: "hash",
        userId: "user",
      }),
    ).toThrow("after now");
    await expect(
      relayMailOutbox(createMemoryMailOutboxStore(), () => undefined, policy, {
        limit: -1,
        now: 0,
      }),
    ).rejects.toThrow("mail outbox relay limit must be a positive integer");
  });
});

describe("stores expired records", () => {
  it("claims over an expired endpoint record and job record", async () => {
    const endpoint = createSqliteEndpointIdempotencyStore({ path: ":memory:" });
    await endpoint.claim("k", { expiresAt: 100, fingerprint: "f", id: "one" }, 0);
    await expect(
      endpoint.claim("k", { expiresAt: 300, fingerprint: "f", id: "two" }, 200),
    ).resolves.toEqual({ kind: "claimed" });
    endpoint.close();
    const job = createSqliteJobDedupeStore({ path: ":memory:" });
    await job.claim("k", { expiresAt: 100, fingerprint: "f", id: "one" }, 0);
    await expect(
      job.claim("k", { expiresAt: 300, fingerprint: "f", id: "two" }, 200),
    ).resolves.toEqual({ kind: "claimed" });
    job.close();
  });

  it("does not return a page cache entry after its expiry", () => {
    const cache = createPageCache<string>();
    cache.set("k", "value", { now: 0, tags: [], ttlMs: 10 });
    expect(cache.get("k", 20)).toBeUndefined();
  });

  it("denies a rate limit window already over its limit", () => {
    const state = [1000, 1000, 1000],
      options = { limit: 2, now: 0, windowMs: 1000 };
    expect(peekRateLimitWindow(state, options).decision.allowed).toBe(false);
    const consumed = consumeRateLimitWindow(state, options);
    expect(consumed.decision.allowed).toBe(false);
    expect(consumed.state).toHaveLength(3);
  });
});

describe("mail outbox lease expiry", () => {
  it("cancels and reclaims after the lease expires, and refuses late completion", async () => {
    const cancelling = createMemoryMailOutboxStore();
    await cancelling.insertIfAbsent(message("a"), 0);
    await cancelling.claimDue(0, 1, 10);
    await expect(cancelling.cancelPending("a", false, 20)).resolves.toBe(true);

    const reclaiming = createMemoryMailOutboxStore();
    await reclaiming.insertIfAbsent(message("b"), 0);
    const first = await reclaiming.claimDue(0, 1, 10);
    const second = await reclaiming.claimDue(20, 1, 10);
    expect(second.claimed).toHaveLength(1);
    expect(first.claimed).toHaveLength(1);

    const completing = createMemoryMailOutboxStore();
    await completing.insertIfAbsent(message("late"), 0);
    const late = await completing.claimDue(0, 1, 10);
    const claim = late.claimed[0] as { entry: { id: string }; leaseToken: string };
    await expect(
      completing.completeClaim(claim.entry.id, claim.leaseToken, { kind: "sent" }, false, 20),
    ).resolves.toBe(false);
  });

  it("dead-letters when attempts already exceed a lowered maxAttempts", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("c"), 0);
    await relayMailOutbox(store, failSend, policy, { now: 0 });
    await relayMailOutbox(store, failSend, policy, { now: 1 });
    const result = await relayMailOutbox(
      store,
      failSend,
      { ...policy, maxAttempts: 1 },
      { now: 3 },
    );
    expect(result.dead).toBe(1);
    await expect(store.list()).resolves.toMatchObject([{ attempts: 3, status: "dead" }]);
  });
});

describe("page cache generation bounds", () => {
  it("clamps a kv generation stored beyond the epoch scale", async () => {
    const { entries, kv } = fakeKv();
    entries.set("page-cache:generation:t", {
      expirationTtl: undefined,
      value: String(SCALE + 5),
    });
    await expect(createKvPageCacheStore(kv).tagGenerations?.(["t"])).resolves.toEqual([0]);
  });

  it("bumps a kv generation stored beyond the epoch scale from the epoch base", async () => {
    const { entries, kv } = fakeKv();
    entries.set("page-cache:generation:t", {
      expirationTtl: undefined,
      value: String(SCALE + 5),
    });
    await createKvPageCacheStore(kv).invalidateTags(["t"]);
    expect(entries.get("page-cache:generation:t")?.value).toBe("1");
    expect(entries.has("page-cache:generation-epoch")).toBe(false);
  });

  it("clamps a sqlite generation stored beyond the epoch scale", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-stores-boundary-")),
      path = join(dir, "cache.sqlite");
    try {
      const first = createSqlitePageCacheStore({ path });
      await first.invalidateTags(["t"]);
      first.close();
      const raw = new DatabaseSync(path);
      raw
        .prepare("UPDATE page_cache_tag_generations SET generation = ? WHERE tag = ?")
        .run(SCALE + 5, "t");
      raw.close();
      const reopened = createSqlitePageCacheStore({ path });
      await expect(reopened.tagGenerations?.(["t"])).resolves.toEqual([0]);
      reopened.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("leaves orphan tag rows alone when invalidating no tags", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.tagGenerations?.([]);
    compat.raw.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)").run("t", "ghost");
    await store.invalidateTags([]);
    const row = compat.raw.prepare("SELECT COUNT(*) AS count FROM page_cache_tags").get() as {
      count: number;
    };
    expect(row.count).toBe(1);
    compat.close();
  });

  it("leaves sqlite orphan tag rows alone when invalidating no tags", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-stores-boundary-")),
      path = join(dir, "cache.sqlite");
    try {
      const store = createSqlitePageCacheStore({ path }),
        raw = new DatabaseSync(path);
      raw.prepare("INSERT INTO page_cache_tags (tag, key) VALUES (?, ?)").run("t", "ghost");
      await store.invalidateTags([]);
      const row = raw.prepare("SELECT COUNT(*) AS count FROM page_cache_tags").get() as {
        count: number;
      };
      raw.close();
      store.close();
      expect(row.count).toBe(1);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("batches a full chunk of deletes in one batch", async () => {
    const compat = createD1Compat();
    let batches = 0;
    const db = {
      ...compat.db,
      batch: async (statements: Parameters<typeof compat.db.batch>[0]) => {
        batches += 1;
        return compat.db.batch(statements);
      },
    };
    const store = createD1PageCacheStore(db as typeof compat.db);
    await store.tagGenerations?.([]);
    batches = 0;
    await store.invalidateTags(Array.from({ length: 99 }, (_, index) => `t${index}`));
    expect(batches).toBe(3);
    compat.close();
  });

  it("does not reset the epoch for existing tags near the tracked cap", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.tagGenerations?.([]);
    const insert = compat.raw.prepare(
      "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1)",
    );
    for (let index = 0; index < 4095; index += 1) {
      insert.run(`t${index}`);
    }
    await store.invalidateTags(["t0", "t1", "new"]);
    await expect(store.tagGenerations?.(["t0", "new"])).resolves.toEqual([2, 1]);
    compat.close();
  });

  it("resets the d1 epoch when tracked generations already pass the cap", async () => {
    const compat = createD1Compat(),
      store = createD1PageCacheStore(compat.db);
    await store.tagGenerations?.([]);
    const insert = compat.raw.prepare(
      "INSERT INTO page_cache_tag_generations (tag, generation) VALUES (?, 1)",
    );
    for (let index = 0; index < 4097; index += 1) {
      insert.run(`t${index}`);
    }
    await store.invalidateTags(["new"]);
    await expect(store.tagGenerations?.(["t0", "new"])).resolves.toEqual([SCALE, SCALE + 1]);
    compat.close();
  });
});
