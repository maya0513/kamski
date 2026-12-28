import type { StoreScope } from "@kamski-js/core";
import { assertSqlStoreScope, type AccountSqlExecutor } from "./account-sql.ts";
import {
  assertPasswordChangeInput,
  type PasswordChangeResult,
  type PasswordChangeStore,
} from "./password-change-store.ts";
import {
  assertPasswordResetCredentialTable,
  type PasswordResetCredentialTable,
} from "./password-reset-store.ts";
import { decodeCredentialRow } from "./password-reset-sql.ts";

export function createSqlPasswordChangeStore(
  executor: AccountSqlExecutor,
  credentialsInput: PasswordResetCredentialTable,
  options: { scope: StoreScope },
): PasswordChangeStore {
  const credentials = assertPasswordResetCredentialTable(credentialsInput),
    scope = assertSqlStoreScope(
      "createSqlPasswordChangeStore",
      (options as { scope?: unknown } | undefined)?.scope,
    );
  return {
    atomicity: "transactional",
    changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically: async (
      input,
    ): Promise<PasswordChangeResult> => {
      assertPasswordChangeInput(input);
      await executor.ensure();
      const results = await executor.transact([
          {
            params: [
              input.now,
              input.userId,
              input.expectedPasswordHash,
              input.userId,
              input.userId,
              input.expectedPasswordHash,
            ],
            sql: `UPDATE kamski_password_reset_tokens SET used_at = ?1 WHERE user_id = ?2 AND used_at IS NULL AND claim_id IS NULL AND ((?3 IS NULL AND NOT EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ?4)) OR EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ?5 AND ${credentials.passwordHashColumn} = ?6))`,
          },
          {
            params: [
              input.userId,
              input.passwordHash,
              credentials.initialEpoch + 1,
              input.expectedPasswordHash,
              input.userId,
              input.expectedPasswordHash,
            ],
            sql: `INSERT INTO ${credentials.table} (${credentials.userIdColumn}, ${credentials.passwordHashColumn}, ${credentials.epochColumn}) SELECT ?1, ?2, ?3 WHERE ?4 IS NULL OR EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ?5) ON CONFLICT(${credentials.userIdColumn}) DO UPDATE SET ${credentials.passwordHashColumn} = excluded.${credentials.passwordHashColumn}, ${credentials.epochColumn} = ${credentials.table}.${credentials.epochColumn} + 1 WHERE ${credentials.table}.${credentials.passwordHashColumn} = ?6 RETURNING ${credentials.epochColumn} AS epoch, ${credentials.userIdColumn} AS userId`,
          },
        ]),
        row = results[1]?.[0];
      if (row === undefined) {
        return { kind: "conflict" };
      }
      const credential = decodeCredentialRow("password change", row, credentials);
      return { epoch: credential.epoch, kind: "changed", userId: credential.userId };
    },
    scope,
  };
}
