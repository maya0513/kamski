import { describe, expect, it } from "vite-plus/test";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";
import type { AccountSqlExecutor, AccountSqlStatement } from "./account-sql.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createGate, gatedDb } from "./d1.test-helpers.ts";
import {
  assertPasswordResetCredentialTable,
  hashPasswordResetToken,
} from "./password-reset-store.ts";
import { createSqlPasswordResetStore, decodeCredentialRow } from "./password-reset-sql.ts";
import { createMemoryRateLimitStore } from "./rate-limit-store.ts";
import { createD1RateLimitStore } from "./rate-limit-store-d1.ts";
import {
  assertRateLimitOptions,
  assertRateLimitRecordOptions,
  consumeRateLimitWindow,
  recordRateLimitWindow,
} from "./rate-limit-window.ts";

const credentials = {
  epochColumn: "auth_version",
  initialEpoch: 0,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

describe("password reset survivor edges", () => {
  it("shows a NaN userId in the corrupt credential row error", () => {
    expect(() =>
      decodeCredentialRow("password reset", { epoch: 1, userId: Number.NaN }, credentials),
    ).toThrow("password reset row (userId NaN) is corrupt: userId");
  });

  it("rejects an empty userId in a credential row", () => {
    expect(() =>
      decodeCredentialRow("password reset", { epoch: 1, userId: "" }, credentials),
    ).toThrow("is corrupt: userId does not match the table schema");
  });

  it("rejects a numeric userId in a credential row", () => {
    expect(() =>
      decodeCredentialRow("password reset", { epoch: 1, userId: 7 }, credentials),
    ).toThrow("is corrupt: userId does not match the table schema");
  });

  it("binds now and the claim id when marking the redeemed token used", async () => {
    const batches: AccountSqlStatement[][] = [];
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async (statements) => {
        batches.push(statements);
        return [[], [], [{ epoch: 1, userId: "user-1" }], []];
      },
    };
    const store = createSqlPasswordResetStore(executor, credentials, { scope: "host" });
    await store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
      now: 1000,
      passwordHash: "hash",
      tokenHash: "token-hash",
    });
    expect(batches[0]?.[3]?.params).toEqual([1000, batches[0]?.[0]?.params[1]]);
    expect(typeof batches[0]?.[3]?.params[1]).toBe("string");
  });

  it("rejects a non-string credential table identifier", () => {
    expect(() =>
      assertPasswordResetCredentialTable({ ...credentials, table: ["user_credentials"] as never }),
    ).toThrow("password reset credential table table must be a plain SQL identifier");
  });

  it("rejects a non-string token", async () => {
    await expect(hashPasswordResetToken(7 as never)).rejects.toThrow(
      "password reset token must be a non-empty string",
    );
  });
});

describe("rate limit survivor edges", () => {
  it("names limit and windowMs in positive integer errors", () => {
    expect(() => assertRateLimitOptions({ limit: "x" as never, now: 0, windowMs: 1000 })).toThrow(
      "rate limit limit must be a positive integer",
    );
    expect(() => assertRateLimitRecordOptions({ now: 0, windowMs: "x" as never })).toThrow(
      "rate limit windowMs must be a positive integer",
    );
  });

  it("accepts now plus windowMs equal to the maximum safe integer", () => {
    expect(
      assertRateLimitOptions({
        limit: 1,
        now: Number.MAX_SAFE_INTEGER - 1000,
        windowMs: 1000,
      }).now,
    ).toBe(Number.MAX_SAFE_INTEGER - 1000);
  });

  it("keeps consume and record window state sorted", () => {
    expect(
      consumeRateLimitWindow([5000, 3000], { limit: 10, now: 0, windowMs: 1000 }).state,
    ).toEqual([1000, 3000, 5000]);
    expect(recordRateLimitWindow([5000, 3000], { now: 0, windowMs: 1000 })).toEqual([
      1000, 3000, 5000,
    ]);
  });

  it("does not evict another key when consuming an existing key at capacity", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 10_000 });
    await store.consume("b", { limit: 1, now: 0, windowMs: 10_000 });
    await store.consume("a", { limit: 10, now: 0, windowMs: 10_000 });
    await expect(store.peek("b", { limit: 1, now: 0, windowMs: 10_000 })).resolves.toMatchObject({
      allowed: false,
      remaining: 0,
    });
  });

  it("prunes an entry expiring exactly now before evicting live entries", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 2 });
    await store.consume("b", { limit: 1, now: 0, windowMs: 10_000 });
    await store.consume("a", { limit: 1, now: 0, windowMs: 1000 });
    await store.consume("c", { limit: 1, now: 1000, windowMs: 10_000 });
    await expect(store.peek("b", { limit: 1, now: 1000, windowMs: 10_000 })).resolves.toMatchObject(
      { allowed: false, remaining: 0 },
    );
  });

  it("evicts the oldest key when recording a new key at capacity", async () => {
    const store = createMemoryRateLimitStore({ maxEntries: 1 });
    await store.record("a", { now: 0, windowMs: 10_000 });
    await store.record("b", { now: 0, windowMs: 10_000 });
    await expect(store.peek("a", { limit: 1, now: 0, windowMs: 10_000 })).resolves.toMatchObject({
      allowed: true,
      remaining: 1,
    });
  });

  it("does not settle d1 record until the batch settles", async () => {
    const compat = createD1Compat(),
      gate = createGate(),
      preparedSql: string[] = [];
    let batches = 0;
    const store = createD1RateLimitStore(
      gatedDb({
        compat,
        gate,
        gateBatch: () => {
          batches += 1;
          return batches > 1;
        },
        preparedSql,
      }),
    );
    await store.record("a", { now: 0, windowMs: 1000 });
    gate.arm();
    const recording = store.record("b", { now: 0, windowMs: 1000 });
    await expectPending(recording);
    gate.release();
    await recording;
    compat.close();
  });
});
