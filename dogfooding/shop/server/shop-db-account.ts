import { and, asc, eq, gt, isNotNull, isNull, lte, ne } from "drizzle-orm";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { credentialsTable, emailOutboxTable, passwordResetTokensTable } from "./db-schema.ts";

export interface StoredCredential {
  authVersion: number;
  passwordHash: string;
  userId: string;
}

export interface OutboxMessage {
  attempts: number;
  body: string;
  createdAt: number;
  id: string;
  lastError: string | null;
  nextAttemptAt: number | null;
  recipient: string;
  sentAt: number | null;
  status: "failed" | "pending" | "sent";
  subject: string;
}

export interface IssuePasswordResetInput {
  body: string;
  expiresAt: number;
  now: number;
  outboxId: string;
  recipient: string;
  subject: string;
  tokenHash: string;
  userId: string;
}

export type RedeemPasswordResetResult =
  | { authVersion: number; ok: true; userId: string }
  | { ok: false };

export interface AccountDb {
  credentialFor(userId: string): Promise<StoredCredential | undefined>;
  dueOutbox(now: number, limit: number): Promise<OutboxMessage[]>;
  issuePasswordReset(input: IssuePasswordResetInput): Promise<void>;
  listOutbox(): Promise<OutboxMessage[]>;
  markOutboxAttemptFailed(id: string, error: string, nextAttemptAt: number | null): Promise<void>;
  markOutboxSent(id: string, now: number): Promise<void>;
  redeemPasswordReset(
    tokenHash: string,
    passwordHash: string,
    now: number,
  ): Promise<RedeemPasswordResetResult>;
  resetTokenUserId(tokenHash: string, now: number): Promise<string | undefined>;
}

type OutboxRow = typeof emailOutboxTable.$inferSelect;

function toOutboxMessage(row: OutboxRow): OutboxMessage {
  return { ...row, status: row.status as OutboxMessage["status"] };
}

export function createAccountDb(
  db: SqliteRemoteDatabase,
  ensure: () => Promise<void>,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): AccountDb {
  const credentialFor = async (userId: string): Promise<StoredCredential | undefined> => {
    await ensure();
    const rows = await db
      .select()
      .from(credentialsTable)
      .where(eq(credentialsTable.userId, userId));
    return rows[0];
  };

  const liveToken = async (tokenHash: string, now: number) => {
    const rows = await db
      .select()
      .from(passwordResetTokensTable)
      .where(
        and(
          eq(passwordResetTokensTable.tokenHash, tokenHash),
          isNull(passwordResetTokensTable.usedAt),
          gt(passwordResetTokensTable.expiresAt, now),
        ),
      );
    return rows[0];
  };

  return {
    credentialFor,
    dueOutbox: async (now, limit) => {
      await ensure();
      const rows = await db
        .select()
        .from(emailOutboxTable)
        .where(
          and(
            eq(emailOutboxTable.status, "pending"),
            isNotNull(emailOutboxTable.nextAttemptAt),
            lte(emailOutboxTable.nextAttemptAt, now),
          ),
        )
        .orderBy(asc(emailOutboxTable.createdAt), asc(emailOutboxTable.id))
        .limit(limit);
      return rows.map(toOutboxMessage);
    },
    issuePasswordReset: (input) =>
      serialize(async (): Promise<void> => {
        await ensure();
        await db
          .update(passwordResetTokensTable)
          .set({ usedAt: input.now })
          .where(
            and(
              eq(passwordResetTokensTable.userId, input.userId),
              isNull(passwordResetTokensTable.usedAt),
            ),
          );
        await db.insert(passwordResetTokensTable).values({
          createdAt: input.now,
          expiresAt: input.expiresAt,
          tokenHash: input.tokenHash,
          usedAt: null,
          userId: input.userId,
        });
        await db.insert(emailOutboxTable).values({
          attempts: 0,
          body: input.body,
          createdAt: input.now,
          id: input.outboxId,
          lastError: null,
          nextAttemptAt: input.now,
          recipient: input.recipient,
          sentAt: null,
          status: "pending",
          subject: input.subject,
        });
      }),
    listOutbox: async () => {
      await ensure();
      const rows = await db
        .select()
        .from(emailOutboxTable)
        .orderBy(asc(emailOutboxTable.createdAt), asc(emailOutboxTable.id));
      return rows.map(toOutboxMessage);
    },
    markOutboxAttemptFailed: (id, error, nextAttemptAt) =>
      serialize(async (): Promise<void> => {
        await ensure();
        const rows = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, id));
        const row = rows[0] as OutboxRow;
        await db
          .update(emailOutboxTable)
          .set({
            attempts: row.attempts + 1,
            lastError: error,
            nextAttemptAt,
            status: nextAttemptAt === null ? "failed" : "pending",
          })
          .where(eq(emailOutboxTable.id, id));
      }),
    markOutboxSent: (id, now) =>
      serialize(async (): Promise<void> => {
        await ensure();
        const rows = await db.select().from(emailOutboxTable).where(eq(emailOutboxTable.id, id));
        const row = rows[0] as OutboxRow;
        await db
          .update(emailOutboxTable)
          .set({
            attempts: row.attempts + 1,
            lastError: null,
            nextAttemptAt: null,
            sentAt: now,
            status: "sent",
          })
          .where(eq(emailOutboxTable.id, id));
      }),
    redeemPasswordReset: (tokenHash, passwordHash, now) =>
      serialize(async (): Promise<RedeemPasswordResetResult> => {
        await ensure();
        const token = await liveToken(tokenHash, now);
        if (token === undefined) {
          return { ok: false };
        }
        const claimed = await db
          .update(passwordResetTokensTable)
          .set({ usedAt: now })
          .where(
            and(
              eq(passwordResetTokensTable.tokenHash, tokenHash),
              isNull(passwordResetTokensTable.usedAt),
              gt(passwordResetTokensTable.expiresAt, now),
            ),
          )
          .returning();
        if (claimed.length === 0) {
          return { ok: false };
        }
        await db
          .update(passwordResetTokensTable)
          .set({ usedAt: now })
          .where(
            and(
              eq(passwordResetTokensTable.userId, token.userId),
              ne(passwordResetTokensTable.tokenHash, tokenHash),
              isNull(passwordResetTokensTable.usedAt),
            ),
          );
        const existing = await credentialFor(token.userId);
        const authVersion = (existing?.authVersion ?? 1) + 1;
        await db
          .insert(credentialsTable)
          .values({ authVersion, passwordHash, userId: token.userId })
          .onConflictDoUpdate({
            set: { authVersion, passwordHash },
            target: credentialsTable.userId,
          });
        return { authVersion, ok: true, userId: token.userId };
      }),
    resetTokenUserId: async (tokenHash, now) => {
      await ensure();
      const token = await liveToken(tokenHash, now);
      return token?.userId;
    },
  };
}
