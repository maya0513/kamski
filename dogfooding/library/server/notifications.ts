import { v } from "@kamski-js/validation";
import { fineFor, overdueDays, type CirculationState, type Loan } from "./circulation.ts";
import type { Book, User } from "./data.ts";

export type OverdueNoticeStatus = "cancelled" | "failed" | "pending" | "sent";

export interface OverdueNotice {
  attempts: number;
  bookSlug: string;
  bookTitle: string;
  createdOn: string;
  daysOverdue: number;
  dueAt: string;
  email: string;
  fineYen: number;
  id: string;
  lastError: string | null;
  loanId: string;
  sentOn: string | null;
  status: OverdueNoticeStatus;
  userId: string;
}

export interface NotificationOutbox {
  entries: OverdueNotice[];
}

export interface NoticeMessage {
  body: string;
  subject: string;
  to: string;
}

export type NoticeSender = (message: NoticeMessage) => Promise<void>;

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

export function createNotificationOutbox(): NotificationOutbox {
  return { entries: [] };
}

export function overdueNoticeId(loan: Loan): string {
  return `overdue-${loan.id}-${loan.dueAt}`;
}

function noticeStillDue(
  notice: OverdueNotice,
  circulation: CirculationState,
  today: string,
): boolean {
  const loan = circulation.loans.find((entry) => entry.id === notice.loanId);
  return loan !== undefined && overdueNoticeId(loan) === notice.id && overdueDays(loan, today) > 0;
}

export function planOverdueNotices(
  outbox: NotificationOutbox,
  circulation: CirculationState,
  catalog: Book[],
  users: User[],
  today: string,
): OverdueNotice[] {
  for (const notice of outbox.entries) {
    if (
      (notice.status === "pending" || notice.status === "failed") &&
      !noticeStillDue(notice, circulation, today)
    ) {
      notice.status = "cancelled";
    }
  }
  for (const loan of circulation.loans) {
    const days = overdueDays(loan, today);
    const id = overdueNoticeId(loan);
    if (days === 0 || outbox.entries.some((entry) => entry.id === id)) {
      continue;
    }
    const user = users.find((entry) => entry.id === loan.userId);
    if (user === undefined) {
      continue;
    }
    outbox.entries.push({
      attempts: 0,
      bookSlug: loan.bookSlug,
      bookTitle: catalog.find((book) => book.slug === loan.bookSlug)?.title ?? loan.bookSlug,
      createdOn: today,
      daysOverdue: days,
      dueAt: loan.dueAt,
      email: user.email,
      fineYen: fineFor(days),
      id,
      lastError: null,
      loanId: loan.id,
      sentOn: null,
      status: "pending",
      userId: loan.userId,
    });
  }
  return outbox.entries.filter((entry) => entry.status === "pending" || entry.status === "failed");
}

export function overdueNoticeMessage(notice: OverdueNotice): NoticeMessage {
  const days = notice.daysOverdue === 1 ? "1 day" : `${notice.daysOverdue} days`;
  return {
    body: [
      "Hello,",
      "",
      `"${notice.bookTitle}" was due on ${notice.dueAt} and is now ${days} overdue.`,
      `The fine so far is ¥${notice.fineYen}. Please return it to Maple Street Library.`,
      "",
    ].join("\n"),
    subject: `Overdue: ${notice.bookTitle}`,
    to: notice.email,
  };
}

export async function deliverOverdueNotice(
  outbox: NotificationOutbox,
  circulation: CirculationState,
  noticeId: string,
  send: NoticeSender,
  today: string,
): Promise<void> {
  const notice = outbox.entries.find((entry) => entry.id === noticeId);
  if (notice === undefined) {
    throw new Error(`overdue notice ${noticeId} is not in the outbox`);
  }
  if (notice.status === "sent" || notice.status === "cancelled") {
    return;
  }
  if (!noticeStillDue(notice, circulation, today)) {
    notice.status = "cancelled";
    return;
  }
  notice.attempts += 1;
  try {
    await send(overdueNoticeMessage(notice));
  } catch (error) {
    notice.status = "failed";
    notice.lastError = error instanceof Error ? error.message : String(error);
    throw error;
  }
  notice.status = "sent";
  notice.sentOn = today;
  notice.lastError = null;
}

export interface NoticeCounts {
  cancelled: number;
  failed: number;
  pending: number;
  sent: number;
}

export function noticeCounts(outbox: NotificationOutbox): NoticeCounts {
  const counts: NoticeCounts = { cancelled: 0, failed: 0, pending: 0, sent: 0 };
  for (const entry of outbox.entries) {
    counts[entry.status] += 1;
  }
  return counts;
}
