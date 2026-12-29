import { DatabaseSync } from "node:sqlite";
import {
  createD1MailOutboxStore,
  createD1PasswordChangeStore,
  createD1PasswordResetStore,
} from "./account-stores-d1.ts";
import {
  createSqliteMailOutboxStore,
  createSqlitePasswordChangeStore,
  createSqlitePasswordResetStore,
} from "./account-stores-sqlite.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import type { MailOutboxMessage, MailOutboxStore } from "./mail-outbox-store.ts";
import type { PasswordChangeStore } from "./password-change-store.ts";
import type { PasswordResetStore } from "./password-reset-store.ts";
import { createSqliteDriver } from "./sqlite-driver.ts";

export const accountCredentials = {
  epochColumn: "auth_version",
  initialEpoch: 1,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

export interface AccountStores {
  change: PasswordChangeStore;
  close(): void;
  corruptOutboxHtml(idempotencyKey: string): void;
  corruptOutboxSubject(idempotencyKey: string): void;
  outbox: MailOutboxStore;
  readCredential(userId: string): { auth_version: number; password_hash: string } | undefined;
  reset: PasswordResetStore;
  secondReset: PasswordResetStore;
}

export function sqliteAccountStores(): AccountStores {
  const db = new DatabaseSync(":memory:"),
    driver = createSqliteDriver(db, "process");
  return {
    change: createSqlitePasswordChangeStore({ credentials: accountCredentials, driver }),
    close: () => {
      db.close();
    },
    corruptOutboxHtml: (idempotencyKey) => {
      db.prepare("UPDATE kamski_mail_outbox SET html = x'00ff' WHERE idempotency_key = ?").run(
        idempotencyKey,
      );
    },
    corruptOutboxSubject: (idempotencyKey) => {
      db.prepare("UPDATE kamski_mail_outbox SET subject = x'00ff' WHERE idempotency_key = ?").run(
        idempotencyKey,
      );
    },
    outbox: createSqliteMailOutboxStore({ driver }),
    readCredential: (userId) =>
      db
        .prepare("SELECT password_hash, auth_version FROM user_credentials WHERE user_id = ?")
        .get(userId) as { auth_version: number; password_hash: string } | undefined,
    reset: createSqlitePasswordResetStore({ credentials: accountCredentials, driver }),
    secondReset: createSqlitePasswordResetStore({ credentials: accountCredentials, driver }),
  };
}

export function d1AccountStores(): AccountStores {
  const compat = createD1Compat();
  return {
    change: createD1PasswordChangeStore(compat.db, { credentials: accountCredentials }),
    close: () => {
      compat.close();
    },
    corruptOutboxHtml: (idempotencyKey) => {
      compat.raw
        .prepare("UPDATE kamski_mail_outbox SET html = x'00ff' WHERE idempotency_key = ?")
        .run(idempotencyKey);
    },
    corruptOutboxSubject: (idempotencyKey) => {
      compat.raw
        .prepare("UPDATE kamski_mail_outbox SET subject = x'00ff' WHERE idempotency_key = ?")
        .run(idempotencyKey);
    },
    outbox: createD1MailOutboxStore(compat.db),
    readCredential: (userId) =>
      compat.raw
        .prepare("SELECT password_hash, auth_version FROM user_credentials WHERE user_id = ?")
        .get(userId) as { auth_version: number; password_hash: string } | undefined,
    reset: createD1PasswordResetStore(compat.db, { credentials: accountCredentials }),
    secondReset: createD1PasswordResetStore(compat.db, { credentials: accountCredentials }),
  };
}

export function accountMail(key: string): MailOutboxMessage {
  return {
    body: `reset link ${key}`,
    idempotencyKey: key,
    recipient: "mina@example.com",
    subject: "Reset your password",
  };
}

export async function issueAccountReset(
  stores: AccountStores,
  input: { key: string; now?: number; tokenHash: string },
): Promise<void> {
  const now = input.now ?? 1000;
  await stores.reset.issueReplacingPreviousAndEnqueueingMailAtomically({
    expiresAt: now + 30_000,
    mail: accountMail(input.key),
    now,
    tokenHash: input.tokenHash,
    userId: "u-mina",
  });
}
