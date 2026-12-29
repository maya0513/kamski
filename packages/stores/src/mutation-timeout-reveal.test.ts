import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createD1PasswordChangeStore, createD1PasswordResetStore } from "./account-stores-d1.ts";
import {
  createSqlitePasswordChangeStore,
  createSqlitePasswordResetStore,
} from "./account-stores-sqlite.ts";
import { accountCredentials, accountMail } from "./account-stores.test-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import { createSqliteDriver } from "./sqlite-driver.ts";

function schemaNames(raw: DatabaseSync): string[] {
  return (
    raw.prepare("SELECT name FROM kamski_schema_versions ORDER BY name").all() as {
      name: string;
    }[]
  ).map((row) => row.name);
}

describe("account store schema names", () => {
  it("records the sqlite password reset and change schemas under their names", async () => {
    const raw = new DatabaseSync(":memory:");
    const driver = createSqliteDriver(raw, "process");
    const reset = createSqlitePasswordResetStore({ credentials: accountCredentials, driver });
    const change = createSqlitePasswordChangeStore({ credentials: accountCredentials, driver });
    await reset.issueReplacingPreviousAndEnqueueingMailAtomically({
      expiresAt: 31_000,
      mail: accountMail("schema-names"),
      now: 1000,
      tokenHash: "hash-schema-names",
      userId: "u-mina",
    });
    await change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
      expectedPasswordHash: null,
      now: 2000,
      passwordHash: "hash:new",
      userId: "u-mina",
    });
    expect(schemaNames(raw)).toEqual(["mail_outbox", "password_change", "password_reset"]);
    raw.close();
  });

  it("records the d1 password reset and change schemas under their names", async () => {
    const compat = createD1Compat();
    const reset = createD1PasswordResetStore(compat.db, { credentials: accountCredentials });
    const change = createD1PasswordChangeStore(compat.db, { credentials: accountCredentials });
    await reset.issueReplacingPreviousAndEnqueueingMailAtomically({
      expiresAt: 31_000,
      mail: accountMail("schema-names"),
      now: 1000,
      tokenHash: "hash-schema-names",
      userId: "u-mina",
    });
    await change.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
      expectedPasswordHash: null,
      now: 2000,
      passwordHash: "hash:new",
      userId: "u-mina",
    });
    expect(schemaNames(compat.raw)).toEqual(["mail_outbox", "password_change", "password_reset"]);
    compat.close();
  });
});
