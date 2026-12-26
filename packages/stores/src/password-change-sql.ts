import type { StoreScope } from "@kamski-js/core";
import { declaredStoreScope } from "@kamski-js/core/internal";
import {
  corruptRow,
  fieldOf,
  identityOf,
  isNumber,
  isString,
  schemaGate,
  TOKEN_DDL,
  TOKEN_TABLE,
  type AccountSqlExecutor,
} from "./account-sql.ts";
import {
  assertChangePasswordInput,
  type ChangePasswordResult,
  type PasswordChangeStore,
} from "./password-change-store.ts";
import {
  assertPasswordResetCredentialTable,
  type PasswordCredentialTable,
} from "./password-reset-store.ts";

export function createSqlPasswordChangeStore(
  executor: AccountSqlExecutor,
  credentialsValue: PasswordCredentialTable,
  options: { scope: StoreScope },
): PasswordChangeStore {
  const scope = declaredStoreScope(options, "createSqlPasswordChangeStore");
  const credentials = assertPasswordResetCredentialTable(credentialsValue),
    ensure = schemaGate(executor, [
      ...TOKEN_DDL,
      {
        params: [],
        sql: `CREATE TABLE IF NOT EXISTS ${credentials.table} (${credentials.userIdColumn} TEXT PRIMARY KEY, ${credentials.passwordHashColumn} TEXT NOT NULL, ${credentials.epochColumn} INTEGER NOT NULL)`,
      },
    ]);
  return {
    atomicity: "transactional",
    scope,
    changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically: async (
      input,
    ): Promise<ChangePasswordResult> => {
      assertChangePasswordInput(input);
      await ensure();
      const expected = input.expectedPasswordHash,
        results = await executor.transact([
          {
            params: [input.now, input.userId, expected, input.userId, input.userId, expected],
            sql: `UPDATE ${TOKEN_TABLE} SET used_at = ? WHERE user_id = ? AND used_at IS NULL AND ((? IS NULL AND NOT EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ?)) OR EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ? AND ${credentials.passwordHashColumn} = ?))`,
          },
          {
            params: [
              input.userId,
              input.passwordHash,
              credentials.initialEpoch + 1,
              expected,
              input.userId,
              expected,
              input.passwordHash,
              expected,
            ],
            sql: `INSERT INTO ${credentials.table} (${credentials.userIdColumn}, ${credentials.passwordHashColumn}, ${credentials.epochColumn}) SELECT ?, ?, ? WHERE (? IS NULL OR EXISTS (SELECT 1 FROM ${credentials.table} WHERE ${credentials.userIdColumn} = ? AND ${credentials.passwordHashColumn} = ?)) ON CONFLICT(${credentials.userIdColumn}) DO UPDATE SET ${credentials.passwordHashColumn} = ?, ${credentials.epochColumn} = ${credentials.table}.${credentials.epochColumn} + 1 WHERE ${credentials.table}.${credentials.passwordHashColumn} = ? RETURNING ${credentials.userIdColumn} AS userId, ${credentials.epochColumn} AS epoch`,
          },
        ]);
      const [row] = results[1] as Record<string, unknown>[];
      if (row === undefined) {
        return { kind: "conflict" };
      }
      const corrupt = (field: string): Error =>
        corruptRow(
          "password change",
          identityOf(row, ["userId"]),
          field,
          `fix or delete that credential row in ${credentials.table}, then retry`,
        );
      return {
        epoch: fieldOf(row, "epoch", isNumber, corrupt) as number,
        kind: "changed",
        userId: fieldOf(row, "userId", isString, corrupt) as string,
      };
    },
  };
}
