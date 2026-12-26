import type { StoreScope } from "@kamski-js/core";
import { declaredStoreScope } from "@kamski-js/core/internal";
import {
  corruptRow,
  fieldOf,
  identityOf,
  isNumber,
  isString,
  outboxInsert,
  schemaGate,
  OUTBOX_DDL,
  TOKEN_DDL,
  TOKEN_TABLE,
  type AccountSqlExecutor,
} from "./account-sql.ts";
import {
  assertIssuePasswordResetInput,
  assertPasswordResetCredentialTable,
  assertRedeemPasswordResetInput,
  type PasswordResetCredentialTable,
  type PasswordResetStore,
  type RedeemPasswordResetResult,
} from "./password-reset-store.ts";

export function createSqlPasswordResetStore(
  executor: AccountSqlExecutor,
  credentialsValue: PasswordResetCredentialTable,
  options: { scope: StoreScope },
): PasswordResetStore {
  const scope = declaredStoreScope(options, "createSqlPasswordResetStore");
  const credentials = assertPasswordResetCredentialTable(credentialsValue),
    ensure = schemaGate(executor, [
      ...TOKEN_DDL,
      ...OUTBOX_DDL,
      {
        params: [],
        sql: `CREATE TABLE IF NOT EXISTS ${credentials.table} (${credentials.userIdColumn} TEXT PRIMARY KEY, ${credentials.passwordHashColumn} TEXT NOT NULL, ${credentials.epochColumn} INTEGER NOT NULL)`,
      },
    ]);
  return {
    atomicity: "transactional",
    scope,
    issueReplacingPreviousAndEnqueueingMailAtomically: async (input): Promise<void> => {
      assertIssuePasswordResetInput(input);
      await ensure();
      await executor.transact([
        {
          params: [input.now, input.userId],
          sql: `UPDATE ${TOKEN_TABLE} SET used_at = ? WHERE user_id = ? AND used_at IS NULL`,
        },
        {
          params: [input.tokenHash, input.userId, input.now, input.expiresAt],
          sql: `INSERT INTO ${TOKEN_TABLE} (token_hash, user_id, created_at, expires_at, used_at, redeemed_claim) VALUES (?, ?, ?, ?, NULL, NULL)`,
        },
        outboxInsert(input.mail, crypto.randomUUID(), input.now),
      ]);
    },
    redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async (
      input,
    ): Promise<RedeemPasswordResetResult> => {
      assertRedeemPasswordResetInput(input);
      await ensure();
      const claim = crypto.randomUUID(),
        results = await executor.transact([
          {
            params: [input.now, claim, input.tokenHash, input.now],
            sql: `UPDATE ${TOKEN_TABLE} SET used_at = ?, redeemed_claim = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id`,
          },
          {
            params: [input.now, input.tokenHash, claim],
            sql: `UPDATE ${TOKEN_TABLE} SET used_at = ? WHERE used_at IS NULL AND token_hash <> ? AND user_id IN (SELECT user_id FROM ${TOKEN_TABLE} WHERE redeemed_claim = ?)`,
          },
          {
            params: [input.passwordHash, credentials.initialEpoch + 1, claim, input.passwordHash],
            sql: `INSERT INTO ${credentials.table} (${credentials.userIdColumn}, ${credentials.passwordHashColumn}, ${credentials.epochColumn}) SELECT user_id, ?, ? FROM ${TOKEN_TABLE} WHERE redeemed_claim = ? ON CONFLICT(${credentials.userIdColumn}) DO UPDATE SET ${credentials.passwordHashColumn} = ?, ${credentials.epochColumn} = ${credentials.table}.${credentials.epochColumn} + 1 RETURNING ${credentials.userIdColumn} AS userId, ${credentials.epochColumn} AS epoch`,
          },
        ]);
      const [row] = results[2] as Record<string, unknown>[];
      if (row === undefined) {
        return { kind: "invalid" };
      }
      const corrupt = (field: string): Error =>
        corruptRow(
          "password reset",
          identityOf(row, ["userId"]),
          field,
          `fix or delete that credential row in ${credentials.table}, then retry`,
        );
      return {
        epoch: fieldOf(row, "epoch", isNumber, corrupt) as number,
        kind: "redeemed",
        userId: fieldOf(row, "userId", isString, corrupt) as string,
      };
    },
  };
}
