import type { ShopDb } from "./shop-db-core.ts";

export interface OutgoingMail {
  body: string;
  recipient: string;
  subject: string;
}

export type SendMail = (mail: OutgoingMail) => Promise<void>;

export const MAX_MAIL_ATTEMPTS = 5;

export const unconfiguredMailSender: SendMail = async () => {
  throw new Error("no mail provider is configured");
};

export function mailRetryDelayMs(attempts: number): number {
  return Math.min(60_000 * 2 ** (attempts - 1), 3_600_000);
}

export interface DrainResult {
  attempted: number;
  failed: number;
  sent: number;
}

export async function drainOutbox(
  db: ShopDb,
  send: SendMail,
  now: number = Date.now(),
  limit: number = 20,
): Promise<DrainResult> {
  const due = await db.dueOutbox(now, limit);
  const result: DrainResult = { attempted: 0, failed: 0, sent: 0 };
  for (const message of due) {
    result.attempted += 1;
    try {
      await send({
        body: message.body,
        recipient: message.recipient,
        subject: message.subject,
      });
      await db.markOutboxSent(message.id, now);
      result.sent += 1;
    } catch (error) {
      const attempts = message.attempts + 1;
      const exhausted = attempts >= MAX_MAIL_ATTEMPTS;
      await db.markOutboxAttemptFailed(
        message.id,
        error instanceof Error ? error.message : String(error),
        exhausted ? null : now + mailRetryDelayMs(attempts),
      );
      result.failed += 1;
    }
  }
  return result;
}
