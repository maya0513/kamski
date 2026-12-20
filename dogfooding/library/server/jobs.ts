import { defineJobs, type JobQueue } from "@kamski-js/backend";
import { v, type Infer } from "@kamski-js/validation";
import type { CirculationState } from "./circulation.ts";
import type { Book, User } from "./data.ts";
import { dedupeStore } from "./job-dedupe.ts";
import {
  deliverOverdueNotice,
  planOverdueNotices,
  type NotificationOutbox,
  type NoticeSender,
} from "./notifications.ts";

export const OVERDUE_NOTICES_CRON = "0 9 * * *";

const sendOverdueNoticePayload = v.object({ noticeId: v.string({ minLength: 1 }) });

export type LibraryJobPayloads = {
  queueOverdueNotices: null;
  sendOverdueNotice: Infer<typeof sendOverdueNoticePayload>;
};

export interface JobsCtx {
  books: Book[];
  circulation: CirculationState;
  jobQueue: JobQueue<LibraryJobPayloads>;
  outbox: NotificationOutbox;
  sendNotice: NoticeSender;
  today(): string;
  users: User[];
}

export const jobs = defineJobs({
  dedupeStore,
  jobs: {
    queueOverdueNotices: {
      handler: async (ctx: JobsCtx) => {
        const queued = planOverdueNotices(
          ctx.outbox,
          ctx.circulation,
          ctx.books,
          ctx.users,
          ctx.today(),
        );
        for (const notice of queued) {
          await ctx.jobQueue.enqueue(
            "sendOverdueNotice",
            { noticeId: notice.id },
            { idempotencyKey: notice.id },
          );
        }
      },
      payload: v.null(),
    },
    sendOverdueNotice: {
      handler: async (ctx: JobsCtx, payload) => {
        await deliverOverdueNotice(
          ctx.outbox,
          ctx.circulation,
          payload.noticeId,
          ctx.sendNotice,
          ctx.today(),
        );
      },
      idempotency: {
        onPayloadMismatch: "reject",
        retainCompletedMs: 86_400_000,
        retainPendingMs: 3_600_000,
        scope: "job",
      },
      maxAttempts: 3,
      payload: sendOverdueNoticePayload,
      retryDelayMs: 500,
    },
  },
  schedules: [{ cron: OVERDUE_NOTICES_CRON, job: "queueOverdueNotices", payload: null, timeZone: "UTC" }],
});
