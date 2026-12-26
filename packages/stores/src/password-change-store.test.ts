import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createSqlitePasswordChangeStore } from "./account-stores-sqlite.ts";
import { createSqliteDriver } from "./sqlite-driver.ts";
import {
  accountCredentials,
  d1AccountStores,
  issueAccountReset,
  sqliteAccountStores,
} from "./account-stores.test-helpers.ts";
import type { AccountSqlExecutor } from "./account-sql.ts";
import { createSqlPasswordChangeStore } from "./password-change-sql.ts";
import { assertPasswordChangeStore } from "./password-change-store.ts";

for (const [name, make] of [
  ["sqlite", sqliteAccountStores],
  ["d1", d1AccountStores],
] as const) {
  describe(`${name} password change store`, () => {
    it("creates the credential row, bumps the epoch, and invalidates reset tokens", async () => {
      const stores = make();
      try {
        expect(stores.change.atomicity).toBe("transactional");
        await issueAccountReset(stores, { key: "mail-1", tokenHash: "hash-1" });
        await expect(
          stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
            expectedPasswordHash: null,
            now: 2000,
            passwordHash: "hash-new",
            userId: "u-mina",
          }),
        ).resolves.toEqual({ epoch: 2, kind: "changed", userId: "u-mina" });
        expect(stores.readCredential("u-mina")).toEqual({
          auth_version: 2,
          password_hash: "hash-new",
        });
        await expect(
          stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 3000,
            passwordHash: "hash-reset",
            tokenHash: "hash-1",
          }),
        ).resolves.toEqual({ kind: "invalid" });
      } finally {
        stores.close();
      }
    });

    it("changes an existing credential only while the expected hash still matches", async () => {
      const stores = make();
      try {
        await stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
          expectedPasswordHash: null,
          now: 1000,
          passwordHash: "hash-1",
          userId: "u-mina",
        });
        await issueAccountReset(stores, { key: "mail-1", now: 2000, tokenHash: "token-1" });
        await expect(
          stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
            expectedPasswordHash: "hash-stale",
            now: 3000,
            passwordHash: "hash-2",
            userId: "u-mina",
          }),
        ).resolves.toEqual({ kind: "conflict" });
        expect(stores.readCredential("u-mina")).toEqual({
          auth_version: 2,
          password_hash: "hash-1",
        });
        await expect(
          stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
            expectedPasswordHash: null,
            now: 3000,
            passwordHash: "hash-2",
            userId: "u-mina",
          }),
        ).resolves.toEqual({ kind: "conflict" });
        await expect(
          stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
            expectedPasswordHash: "hash-1",
            now: 4000,
            passwordHash: "hash-2",
            userId: "u-mina",
          }),
        ).resolves.toEqual({ epoch: 3, kind: "changed", userId: "u-mina" });
        expect(stores.readCredential("u-mina")).toEqual({
          auth_version: 3,
          password_hash: "hash-2",
        });
        await expect(
          stores.reset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
            now: 5000,
            passwordHash: "hash-reset",
            tokenHash: "token-1",
          }),
        ).resolves.toEqual({ kind: "invalid" });
      } finally {
        stores.close();
      }
    });

    it("conflicts without creating a row when the expected hash has no credential", async () => {
      const stores = make();
      try {
        await expect(
          stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
            expectedPasswordHash: "hash-gone",
            now: 1000,
            passwordHash: "hash-new",
            userId: "u-mina",
          }),
        ).resolves.toEqual({ kind: "conflict" });
        expect(stores.readCredential("u-mina")).toBeUndefined();
      } finally {
        stores.close();
      }
    });
  });
}

describe("password change store declaration", () => {
  it("rejects a store that cannot change atomically", () => {
    for (const value of [
      null,
      {},
      { atomicity: "single-process", scope: "process" },
      {
        atomicity: "transactional",
        changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically: async () => ({
          kind: "conflict",
        }),
        scope: "everywhere",
      },
      { atomicity: "transactional", scope: "shared" },
    ]) {
      expect(() => assertPasswordChangeStore(value)).toThrow(
        "cannot change the password, bump the credential epoch, and invalidate reset tokens atomically is not accepted",
      );
    }
  });

  it("rejects invalid change inputs before touching the database", async () => {
    const stores = sqliteAccountStores();
    try {
      const change = async (
        input: Parameters<
          typeof stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically
        >[0],
      ) => stores.change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically(input);
      await expect(
        change({ expectedPasswordHash: null, now: 0, passwordHash: "h", userId: "" }),
      ).rejects.toThrow("password change userId must be a non-empty string");
      await expect(
        change({ expectedPasswordHash: null, now: 0, passwordHash: "", userId: "u-1" }),
      ).rejects.toThrow("password change passwordHash must be a non-empty string");
      await expect(
        change({ expectedPasswordHash: "", now: 0, passwordHash: "h", userId: "u-1" }),
      ).rejects.toThrow(
        "password change expectedPasswordHash must be a non-empty string, or null when no credential row exists yet",
      );
      await expect(
        change({ expectedPasswordHash: 7 as never, now: 0, passwordHash: "h", userId: "u-1" }),
      ).rejects.toThrow("expectedPasswordHash must be a non-empty string, or null");
      await expect(
        change({ expectedPasswordHash: null, now: -1, passwordHash: "h", userId: "u-1" }),
      ).rejects.toThrow("timestamp");
    } finally {
      stores.close();
    }
  });

  it("accepts a transactional password change store", () => {
    const stores = sqliteAccountStores();
    try {
      expect(assertPasswordChangeStore(stores.change)).toBe(stores.change);
    } finally {
      stores.close();
    }
  });

  it("closes the sqlite password change store", () => {
    const store = createSqlitePasswordChangeStore({
      credentials: accountCredentials,
      driver: createSqliteDriver(new DatabaseSync(":memory:"), "process"),
    });
    expect(store.scope).toBe("process");
    store.close();
  });

  it("names a corrupt credential row read back after the change", async () => {
    const executor: AccountSqlExecutor = {
      ensure: async () => undefined,
      query: async () => [],
      transact: async () => [[], [{ epoch: "two", userId: "u-1" }]],
    };
    const store = createSqlPasswordChangeStore(executor, accountCredentials, { scope: "host" });
    await expect(
      store.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
        expectedPasswordHash: null,
        now: 1000,
        passwordHash: "hash-new",
        userId: "u-1",
      }),
    ).rejects.toThrow(
      'password change row (userId "u-1") is corrupt: epoch does not match the table schema; fix or delete that credential row in user_credentials, then retry',
    );
  });
});
