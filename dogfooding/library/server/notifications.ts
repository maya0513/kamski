import {
  defineMailOutboxPolicy,
  relayMailOutbox,
  type MailOutboxEntry,
  type MailOutboxPolicy,
  type MailOutboxRelayResult,
  type MailOutboxStore,
  type MailSender,
} from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  daysBetween,
  fineFor,
  overdueDays,
  type CirculationState,
  type Loan,
} from "./circulation.ts";
import type { Book, User } from "./data.ts";

export type OverdueNoticeStatus = "cancelled" | "failed" | "pending" | "sent";

export interface OverdueNoticeRecord {
  bookSlug: string;
  bookTitle: string;
  createdOn: string;
  daysOverdue: number;
  dueAt: string;
  email: string;
  fineYen: number;
  id: string;
  loanId: string;
  userId: string;
}

export interface OverdueNotice extends OverdueNoticeRecord {
  attempts: number;
  lastError: string | null;
  sentOn: string | null;
  status: OverdueNoticeStatus;
}

export interface NoticeMessage {
  body: string;
  subject: string;
  to: string;
}

export const noticeMailPolicy: Readonly<MailOutboxPolicy> = defineMailOutboxPolicy({
  backoffBaseMs: 500,
  backoffMaxMs: 500,
  bodyRetention: "clear-on-sent",
  leaseMs: 60_000,
  maxAttempts: 3,
});

export const overdueNoticeOutput = v.object({
  attempts: v.number(),
  bookSlug: v.string(),
  bookTitle: v.string(),
  createdOn: v.string(),
  daysOverdue: v.number(),
  dueAt: v.string(),
  email: v.string(),
  fineYen: v.number(),
  id: v.string(),
  lastError: v.union([v.string(), v.null()]),
  loanId: v.string(),
  sentOn: v.union([v.string(), v.null()]),
  status: v.union([
    v.literal("cancelled"),
    v.literal("failed"),
    v.literal("pending"),
    v.literal("sent"),
  ]),
  userId: v.string(),
});

export function overdueNoticeId(loan: Loan): string {
  return `overdue-${loan.id}-${loan.dueAt}`;
}

function noticeStillDue(
  record: OverdueNoticeRecord,
  circulation: CirculationState,
  today: string,
): boolean {
  const loan = circulation.loans.find((entry) => entry.id === record.loanId);
  return loan !== undefined && overdueNoticeId(loan) === record.id && overdueDays(loan, today) > 0;
}

export function overdueNoticeMessage(record: OverdueNoticeRecord): NoticeMessage {
  const days = record.daysOverdue === 1 ? "1 day" : `${record.daysOverdue} days`;
  return {
    body: [
      "Hello,",
      "",
      `"${record.bookTitle}" was due on ${record.dueAt} and is now ${days} overdue.`,
      `The fine so far is ¥${record.fineYen}. Please return it to Maple Street Library.`,
      "",
    ].join("\n"),
    subject: `Overdue: ${record.bookTitle}`,
    to: record.email,
  };
}

function dayStartMs(today: string): number {
  return Date.parse(`${today}T00:00:00Z`);
}

function recordOf(
  loan: Loan,
  catalog: Book[],
  email: string,
  createdOn: string,
): OverdueNoticeRecord {
  const daysOverdue = daysBetween(loan.dueAt, createdOn);
  return {
    bookSlug: loan.bookSlug,
    bookTitle: catalog.find((book) => book.slug === loan.bookSlug)?.title ?? loan.bookSlug,
    createdOn,
    daysOverdue,
    dueAt: loan.dueAt,
    email,
    fineYen: fineFor(daysOverdue),
    id: overdueNoticeId(loan),
    loanId: loan.id,
    userId: loan.userId,
  };
}

function recordFromEntry(
  entry: MailOutboxEntry,
  circulation: CirculationState,
  catalog: Book[],
): OverdueNoticeRecord {
  const loan = circulation.loans.find(
    (candidate) => overdueNoticeId(candidate) === entry.idempotencyKey,
  );
  if (loan === undefined) {
    throw new Error(`overdue notice ${entry.idempotencyKey} has no matching loan`);
  }
  return recordOf(
    loan,
    catalog,
    entry.recipient,
    new Date(entry.createdAt).toISOString().slice(0, 10),
  );
}

export async function planOverdueNotices(
  outbox: MailOutboxStore,
  records: OverdueNoticeRecord[],
  circulation: CirculationState,
  catalog: Book[],
  users: User[],
  today: string,
): Promise<OverdueNoticeRecord[]> {
  const now = dayStartMs(today),
    entries = new Map((await outbox.list()).map((entry) => [entry.idempotencyKey, entry])),
    due: OverdueNoticeRecord[] = [];
  for (const record of records) {
    const entry = entries.get(record.id);
    if (entry === undefined || entry.status === "sent" || entry.status === "cancelled") {
      continue;
    }
    if (!noticeStillDue(record, circulation, today)) {
      await outbox.cancelPending(record.id, false, now);
      continue;
    }
    if (entry.status === "dead") {
      await outbox.requeue(record.id, now);
    }
    due.push(record);
  }
  for (const loan of circulation.loans) {
    const days = overdueDays(loan, today),
      id = overdueNoticeId(loan);
    if (days === 0 || records.some((record) => record.id === id)) {
      continue;
    }
    const existing = entries.get(id);
    if (existing !== undefined) {
      const record = recordFromEntry(existing, circulation, catalog);
      records.push(record);
      if (existing.status === "dead") {
        await outbox.requeue(id, now);
        due.push(record);
      } else if (existing.status === "pending") {
        due.push(record);
      }
      continue;
    }
    const user = users.find((entry) => entry.id === loan.userId);
    if (user === undefined) {
      continue;
    }
    const record = recordOf(loan, catalog, user.email, today);
    const message = overdueNoticeMessage(record);
    await outbox.insertIfAbsent(
      {
        body: message.body,
        idempotencyKey: record.id,
        recipient: message.to,
        subject: message.subject,
      },
      now,
    );
    records.push(record);
    due.push(record);
  }
  return due;
}

function viewOf(record: OverdueNoticeRecord, entry: MailOutboxEntry): OverdueNotice {
  return {
    ...record,
    attempts: entry.attempts,
    lastError: entry.lastError,
    sentOn: entry.sentAt === null ? null : new Date(entry.sentAt).toISOString().slice(0, 10),
    status: entry.status === "dead" ? "failed" : entry.status,
  };
}

export async function overdueNoticeViews(
  outbox: MailOutboxStore,
  records: OverdueNoticeRecord[],
  circulation: CirculationState,
  catalog: Book[],
): Promise<OverdueNotice[]> {
  const entries = await outbox.list(),
    byKey = new Map(entries.map((entry) => [entry.idempotencyKey, entry])),
    views = records.map((record) => viewOf(record, byKey.get(record.id) as MailOutboxEntry));
  for (const entry of entries) {
    if (!records.some((record) => record.id === entry.idempotencyKey)) {
      views.push(viewOf(recordFromEntry(entry, circulation, catalog), entry));
    }
  }
  return views;
}

export async function deliverOverdueNotices(
  outbox: MailOutboxStore,
  circulation: CirculationState,
  send: MailSender,
  today: string,
  now: number = Date.now(),
): Promise<MailOutboxRelayResult> {
  return relayMailOutbox(outbox, send, noticeMailPolicy, {
    guard: (entry) =>
      circulation.loans.some(
        (loan) => overdueNoticeId(loan) === entry.idempotencyKey && overdueDays(loan, today) > 0,
      )
        ? "send"
        : "cancel",
    now,
  });
}

export interface NoticeCounts {
  cancelled: number;
  failed: number;
  pending: number;
  sent: number;
}

export function noticeCounts(notices: OverdueNotice[]): NoticeCounts {
  const counts: NoticeCounts = { cancelled: 0, failed: 0, pending: 0, sent: 0 };
  for (const notice of notices) {
    counts[notice.status] += 1;
  }
  return counts;
}
