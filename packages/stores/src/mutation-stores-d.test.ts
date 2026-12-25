import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import { JOB_DEDUPE_MIGRATIONS } from "./job-dedupe-store.ts";
import { createD1RateLimitStore } from "./rate-limit-store-d1.ts";
import { createSqliteRateLimitStore } from "./rate-limit-store-sqlite.ts";
import { createMemoryRateLimitStore } from "./rate-limit-store.ts";
import { createMemoryAuthStateStore } from "./auth-state-store.ts";
import { createMemoryMailOutboxStore } from "./mail-outbox-store.ts";
import {
  assertIssuePasswordResetInput,
  assertRedeemPasswordResetInput,
  createPasswordResetToken,
} from "./password-reset-store.ts";
import { createMemorySessionStore } from "./session-store.ts";
import {
  initialTagGenerationState,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationsMatch,
} from "./tag-generations.ts";

describe("rate limit reset validation", () => {
  it("rejects an invalid key in sqlite and d1", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-mutation-"));
    try {
      const sqlite = createSqliteRateLimitStore({ path: join(dir, "rate.db") });
      await expect(sqlite.reset("")).rejects.toThrow("rate limit store key must be");
      await expect(sqlite.peek("", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow(
        "rate limit store key must be",
      );
      sqlite.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
    const compat = createD1Compat();
    try {
      const d1 = createD1RateLimitStore(compat.db);
      await expect(d1.reset("")).rejects.toThrow("rate limit store key must be");
      await expect(d1.peek("", { limit: 1, now: 0, windowMs: 1000 })).rejects.toThrow(
        "rate limit store key must be",
      );
    } finally {
      compat.close();
    }
  });

  it("waits for d1 schema creation and the delete on reset", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [],
      store = createD1RateLimitStore(
        gatedDb({
          compat,
          gate,
          gateBatch: (_sqls, count) => count === 1,
          gateRun: (sql) => sql.startsWith("DELETE FROM rate_limits"),
          preparedSql,
        }),
      );
    try {
      gate.arm();
      const resetting = store.reset("key");
      await expectPending(resetting);
      gate.release();
      await resetting;
      gate.arm();
      const again = store.reset("key");
      await expectPending(again);
      gate.release();
      await again;
    } finally {
      compat.close();
    }
  });
});

describe("memory rate limit pruning", () => {
  it("keeps pruned entries pruned when time moves backwards", async () => {
    const store = createMemoryRateLimitStore();
    await store.record("k", { now: 0, windowMs: 100 });
    await store.record("k", { now: 50, windowMs: 1000 });
    await expect(store.peek("k", { limit: 10, now: 500, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
    await expect(store.peek("k", { limit: 10, now: 0, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
  });

  it("keeps the denied state pruned when time moves backwards", async () => {
    const store = createMemoryRateLimitStore();
    await store.record("k", { now: 0, windowMs: 100 });
    await store.record("k", { now: 50, windowMs: 1000 });
    const denied = await store.consume("k", { limit: 1, now: 500, windowMs: 1000 });
    expect(denied.allowed).toBe(false);
    await expect(store.peek("k", { limit: 10, now: 0, windowMs: 1000 })).resolves.toMatchObject({
      remaining: 9,
    });
  });
});

describe("memory session cloning", () => {
  it("clones plain objects and arrays by value", async () => {
    const store = createMemorySessionStore<{ items: number[]; name: string }>(),
      data = { items: [1, 2], name: "maya" };
    await store.set("a", data);
    data.items.push(3);
    data.name = "changed";
    const entry = await store.get("a");
    expect(entry?.data).toEqual({ items: [1, 2], name: "maya" });
    expect(Array.isArray(entry?.data.items)).toBe(true);
  });

  it("keeps dates as dates through structured cloning", async () => {
    const store = createMemorySessionStore<{ when: Date }>();
    await store.set("a", { when: new Date("2026-01-01T00:00:00Z") });
    const entry = await store.get("a");
    expect(entry?.data.when).toBeInstanceOf(Date);
    expect(entry?.data.when.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("clones null-prototype objects and sparse arrays", async () => {
    const store = createMemorySessionStore<unknown>(),
      bare: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    bare.name = "maya";
    await store.set("bare", bare);
    await expect(store.get("bare")).resolves.toMatchObject({ data: { name: "maya" } });
    const sparse: unknown[] = [1];
    sparse.length = 3;
    await store.set("sparse", sparse);
    const entry = await store.get("sparse");
    expect(Array.isArray(entry?.data)).toBe(true);
    expect((entry?.data as unknown[] | undefined)?.length).toBe(3);
  });

  it("does not count a failed update as an entry", async () => {
    const store = createMemorySessionStore<string>({ maxEntries: 2 });
    await store.set("a", "a");
    await expect(store.updateIfPresent?.("missing", "x")).resolves.toBe(false);
    await store.set("b", "b");
    await expect(store.get("a")).resolves.toMatchObject({ data: "a" });
    await expect(store.get("b")).resolves.toMatchObject({ data: "b" });
  });
});

describe("tag generation matching", () => {
  it("uses the epoch scale by default", () => {
    const state = { counts: new Map([["numbers", 1]]), epoch: 2 };
    expect(
      tagGenerationsMatch(state, {
        snapshot: [2 * TAG_GENERATION_EPOCH_SCALE + 1],
        tags: ["numbers"],
      }),
    ).toBe(true);
    expect(tagGenerationsMatch(initialTagGenerationState(), { snapshot: [0], tags: ["x"] })).toBe(
      true,
    );
  });
});

describe("job dedupe migrations", () => {
  it("declares the table and its expiry index", () => {
    expect(JOB_DEDUPE_MIGRATIONS).toEqual([
      [
        "CREATE TABLE IF NOT EXISTS job_dedupe_keys (key TEXT PRIMARY KEY, job_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL)",
      ],
      ["CREATE INDEX IF NOT EXISTS job_dedupe_keys_expires_at ON job_dedupe_keys (expires_at)"],
    ]);
  });
});

describe("memory store exact boundaries", () => {
  it("rejects an invalid claim time in memory", async () => {
    const store = createMemoryMailOutboxStore();
    await expect(store.claimDue(Number.NaN, 1, 1000)).rejects.toThrow(
      "mail outbox time must be a non-negative integer millisecond timestamp",
    );
  });

  it("sweeps an entry expiring exactly now before evicting", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      const store = createMemoryAuthStateStore<string>({ maxEntries: 2 });
      await store.put("live", "live", 3600);
      await store.put("stale", "stale", 5);
      vi.setSystemTime(15_000);
      await store.put("next", "next", 3600);
      await expect(store.take("live")).resolves.toBe("live");
      await expect(store.take("next")).resolves.toBe("next");
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires an auth state entry exactly at its deadline", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(10_000);
      const store = createMemoryAuthStateStore<string>();
      await store.put("a", "value", 5);
      vi.setSystemTime(15_000);
      await expect(store.take("a")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("password reset declarations", () => {
  it("rejects an invalid password reset time directly", () => {
    expect(() => {
      assertIssuePasswordResetInput({
        expiresAt: 2000,
        mail: {
          body: "reset link",
          idempotencyKey: "key-1",
          recipient: "mina@example.com",
          subject: "Reset your password",
        },
        now: Number.NaN,
        tokenHash: "hash",
        userId: "user-1",
      });
    }).toThrow("mail outbox time must be a non-negative integer");
    expect(() => {
      assertRedeemPasswordResetInput({ now: -1, passwordHash: "pw", tokenHash: "hash" });
    }).toThrow("mail outbox time must be a non-negative integer");
  });

  it("creates fixed-length base64url tokens", () => {
    for (let index = 0; index < 50; index += 1) {
      expect(createPasswordResetToken()).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    }
  });
});
