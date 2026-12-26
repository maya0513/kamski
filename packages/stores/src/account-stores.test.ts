import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createD1MailOutboxStore, createD1PasswordResetStore } from "./account-stores-d1.ts";
import {
  createSqliteMailOutboxStore,
  createSqlitePasswordResetStore,
} from "./account-stores-sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import type { MailOutboxMessage, MailOutboxStore } from "./mail-outbox-store.ts";
import type { PasswordResetStore } from "./password-reset-store.ts";
import { createSqliteDriver } from "./sqlite-driver.ts";

const credentials = {
  epochColumn: "auth_version",
  initialEpoch: 1,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

interface Stores {
  close(): void;
  outbox: MailOutboxStore;
  readCredential(userId: string): { auth_version: number; password_hash: string } | undefined;
  reset: PasswordResetStore;
  secondReset: PasswordResetStore;
}

function sqliteStores(): Stores {
  const db = new DatabaseSync(":memory:"),
    driver = createSqliteDriver(db, "process");
  return {
    close: () => {
      db.close();
    },
    outbox: createSqliteMailOutboxStore({ driver }),
    readCredential: (userId) =>
      db
        .prepare("SELECT password_hash, auth_version FROM user_credentials WHERE user_id = ?")
        .get(userId) as { auth_version: number; password_hash: string } | undefined,
    reset: createSqlitePasswordResetStore({ credentials, driver }),
    secondReset: createSqlitePasswordResetStore({ credentials, driver }),
  };
}

function d1Stores(): Stores {
  const compat = createD1Compat();
  return {
    close: () => {
      compat.close();
    },
    outbox: createD1MailOutboxStore(compat.db),
    readCredential: (userId) =>
      compat.raw
        .prepare("SELECT password_hash, auth_version FROM user_credentials WHERE user_id = ?")
        .get(userId) as { auth_version: number; password_hash: string } | undefined,
    reset: createD1PasswordResetStore(compat.db, { credentials }),
    secondReset: createD1PasswordResetStore(compat.db, { credentials }),
  };
}

function mail(key: string): MailOutboxMessage {
  return {
    body: `reset link ${key}`,
    idempotencyKey: key,
    recipient: "mina@example.com",
    subject: "Reset your password",
  };
}

async function issue(
  stores: Stores,
  input: { key: string; now?: number; tokenHash: string },
): Promise<void> {
  const now = input.now ?? 1000;
  await stores.reset.issueReplacingPreviousAndEnqueueingMailAtomically({
    expiresAt: now + 30_000,
    mail: mail(input.key),
    now,
    tokenHash: input.tokenHash,
    userId: "u-mina",
  });
}

for (const [name, make] of [
  ["sqlite", sqliteStores],
  ["d1", d1Stores],
] as const) {
  describe(`${name} mail outbox store`, () => {
    it("inserts, claims under lease, completes, and lists", async () => {
      const stores = make();
      try {
        expect(stores.outbox.atomicity).toBe("transactional");
        const inserted = await stores.outbox.insertIfAbsent(mail("a"), 100);
        expect(inserted.kind).toBe("inserted");
        expect(await stores.outbox.insertIfAbsent(mail("a"), 200)).toEqual({
          id: inserted.id,
          kind: "duplicate",
          status: "pending",
        });
        await stores.outbox.insertIfAbsent(mail("b"), 100);
        const claimed = await stores.outbox.claimDue(100, 10, 5000);
        expect(claimed.map((entry) => entry.entry.idempotencyKey)).toEqual(["a", "b"]);
        expect(claimed[0]?.entry).toMatchObject({ attempts: 1, body: "reset link a" });
        expect(await stores.outbox.claimDue(100, 10, 5000)).toEqual([]);
        const [first, second] = claimed as [
          NonNullable<(typeof claimed)[0]>,
          NonNullable<(typeof claimed)[1]>,
        ];
        expect(
          await stores.outbox.completeClaim(first.entry.id, "wrong", { kind: "sent" }, true, 200),
        ).toBe(false);
        expect(
          await stores.outbox.completeClaim(
            first.entry.id,
            first.leaseToken,
            { kind: "sent" },
            true,
            200,
          ),
        ).toBe(true);
        expect(
          await stores.outbox.completeClaim(
            second.entry.id,
            second.leaseToken,
            { error: "smtp down", kind: "failed", nextAttemptAt: 1000 },
            false,
            200,
          ),
        ).toBe(true);
        const entries = await stores.outbox.list();
        expect(entries[0]).toMatchObject({ body: null, sentAt: 200, status: "sent" });
        expect(entries[1]).toMatchObject({
          body: "reset link b",
          lastError: "smtp down",
          nextAttemptAt: 1000,
          status: "pending",
        });
        expect(await stores.outbox.claimDue(999, 10, 5000)).toEqual([]);
        const [retry] = await stores.outbox.claimDue(1000, 10, 5000);
        const retryEntry = retry as NonNullable<typeof retry>;
        expect(retryEntry.entry.attempts).toBe(2);
        await stores.outbox.completeClaim(
          retryEntry.entry.id,
          retryEntry.leaseToken,
          { error: "still down", kind: "failed", nextAttemptAt: null },
          false,
          1000,
        );
        expect((await stores.outbox.list())[1]).toMatchObject({ status: "dead" });
        expect(await stores.outbox.requeue("b", 2000)).toBe(true);
        expect(await stores.outbox.requeue("b", 2000)).toBe(false);
        expect(await stores.outbox.cancelPending("b", true, 2000)).toBe(true);
        expect((await stores.outbox.list())[1]).toMatchObject({ body: null, status: "cancelled" });
        expect(await stores.outbox.cancelPending("b", true, 2000)).toBe(false);
      } finally {
        stores.close();
      }
    });

    it("does not cancel a leased entry and does not requeue a cleared dead entry", async () => {
      const stores = make();
      try {
        await stores.outbox.insertIfAbsent(mail("a"), 0);
        const [claimed] = await stores.outbox.claimDue(0, 1, 1000);
        expect(await stores.outbox.cancelPending("a", false, 500)).toBe(false);
        const entry = claimed as NonNullable<typeof claimed>;
        await stores.outbox.completeClaim(
          entry.entry.id,
          entry.leaseToken,
          { kind: "cancelled" },
          true,
          500,
        );
        expect((await stores.outbox.list())[0]).toMatchObject({ body: null, status: "cancelled" });
        await stores.outbox.insertIfAbsent(mail("c"), 0);
        await stores.outbox.insertIfAbsent(mail("d"), 0);
        const retained = await stores.outbox.claimDue(0, 10, 1000);
        const byKey = new Map(retained.map((item) => [item.entry.idempotencyKey, item]));
        const sentRetained = byKey.get("c") as NonNullable<(typeof retained)[0]>;
        await stores.outbox.completeClaim(
          sentRetained.entry.id,
          sentRetained.leaseToken,
          { kind: "sent" },
          false,
          500,
        );
        const cancelledRetained = byKey.get("d") as NonNullable<(typeof retained)[0]>;
        await stores.outbox.completeClaim(
          cancelledRetained.entry.id,
          cancelledRetained.leaseToken,
          { kind: "cancelled" },
          false,
          500,
        );
        const retainedEntries = await stores.outbox.list();
        expect(retainedEntries.find((item) => item.idempotencyKey === "c")?.body).toBe(
          "reset link c",
        );
        expect(retainedEntries.find((item) => item.idempotencyKey === "d")?.body).toBe(
          "reset link d",
        );
        await stores.outbox.insertIfAbsent(mail("b"), 0);
        const [second] = await stores.outbox.claimDue(0, 1, 1000);
        const secondEntry = second as NonNullable<typeof second>;
        await stores.outbox.completeClaim(
          secondEntry.entry.id,
          secondEntry.leaseToken,
          { error: "down", kind: "failed", nextAttemptAt: null },
          true,
          500,
        );
        expect(await stores.outbox.requeue("b", 600)).toBe(false);
      } finally {
        stores.close();
      }
    });
  });

  describe(`${name} password reset store`, () => {
    it("issues replacing the previous token and enqueueing the mail together", async () => {
      const stores = make();
      try {
        expect(stores.reset.atomicity).toBe("transactional");
        await issue(stores, { key: "mail-1", tokenHash: "hash-1" });
        await issue(stores, { key: "mail-2", now: 2000, tokenHash: "hash-2" });
        expect((await stores.outbox.list()).map((entry) => entry.idempotencyKey)).toEqual([
          "mail-1",
          "mail-2",
        ]);
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "stale",
            tokenHash: "hash-1",
          }),
        ).toEqual({ kind: "invalid" });
        expect(stores.readCredential("u-mina")).toBeUndefined();
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "new-hash",
            tokenHash: "hash-2",
          }),
        ).toEqual({ epoch: 2, kind: "redeemed", userId: "u-mina" });
        expect(stores.readCredential("u-mina")).toEqual({
          auth_version: 2,
          password_hash: "new-hash",
        });
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "again",
            tokenHash: "hash-2",
          }),
        ).toEqual({ kind: "invalid" });
        await issue(stores, { key: "mail-3", now: 4000, tokenHash: "hash-3" });
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 5000,
            passwordHash: "third-hash",
            tokenHash: "hash-3",
          }),
        ).toEqual({ epoch: 3, kind: "redeemed", userId: "u-mina" });
      } finally {
        stores.close();
      }
    });

    it("rolls back the whole issue when the mail insert conflicts", async () => {
      const stores = make();
      try {
        await issue(stores, { key: "mail-1", tokenHash: "hash-1" });
        await expect(
          issue(stores, { key: "mail-1", now: 2000, tokenHash: "hash-2" }),
        ).rejects.toThrow();
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "kept",
            tokenHash: "hash-1",
          }),
        ).toEqual({ epoch: 2, kind: "redeemed", userId: "u-mina" });
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "lost",
            tokenHash: "hash-2",
          }),
        ).toEqual({ kind: "invalid" });
        expect(await stores.outbox.list()).toHaveLength(1);
      } finally {
        stores.close();
      }
    });

    it("redeems exactly once across two store instances and rejects expired tokens", async () => {
      const stores = make();
      try {
        await issue(stores, { key: "mail-1", tokenHash: "hash-1" });
        const results = await Promise.all([
          stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 2000,
            passwordHash: "hash-a",
            tokenHash: "hash-1",
          }),
          stores.secondReset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 2000,
            passwordHash: "hash-b",
            tokenHash: "hash-1",
          }),
        ]);
        expect(results.filter((result) => result.kind === "redeemed")).toHaveLength(1);
        expect(results.filter((result) => result.kind === "invalid")).toHaveLength(1);
        expect(stores.readCredential("u-mina")?.auth_version).toBe(2);
        await issue(stores, { key: "mail-expired", now: 100_000, tokenHash: "hash-expired" });
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 130_000,
            passwordHash: "late",
            tokenHash: "hash-expired",
          }),
        ).toEqual({ kind: "invalid" });
        expect(
          await stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 2000,
            passwordHash: "unknown",
            tokenHash: "no-such-hash",
          }),
        ).toEqual({ kind: "invalid" });
      } finally {
        stores.close();
      }
    });
  });
}

describe("sqlite account store options", () => {
  it("opens its own database from a path and closes it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-account-"));
    try {
      const outbox = createSqliteMailOutboxStore({ path: join(dir, "app.db") });
      await outbox.insertIfAbsent(mail("a"), 0);
      outbox.close();
      const reset = createSqlitePasswordResetStore({
        credentials,
        path: join(dir, "reset.db"),
      });
      await reset.issueReplacingPreviousAndEnqueueingMailAtomically({
        expiresAt: 2000,
        mail: mail("b"),
        now: 1000,
        tokenHash: "hash",
        userId: "u-1",
      });
      reset.close();
      const reopened = createSqliteMailOutboxStore({ path: join(dir, "app.db") });
      expect(await reopened.list()).toHaveLength(1);
      reopened.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("closes a supplied driver", () => {
    const db = new DatabaseSync(":memory:"),
      outbox = createSqliteMailOutboxStore({ driver: createSqliteDriver(db, "process") });
    outbox.close();
    expect(() => db.prepare("SELECT 1")).toThrow();
  });
});

describe("d1 account store schema gate", () => {
  it("retries schema creation after a failure", async () => {
    const compat = createD1Compat();
    let failures = 1;
    const db = {
      batch: async (statements: Parameters<typeof compat.db.batch>[0]) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("d1 unavailable");
        }
        return compat.db.batch(statements);
      },
      prepare: (sql: string) => compat.db.prepare(sql),
    };
    const outbox = createD1MailOutboxStore(db as typeof compat.db);
    await expect(outbox.list()).rejects.toThrow("d1 unavailable");
    expect(await outbox.list()).toEqual([]);
    compat.close();
  });
});
