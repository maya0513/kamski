import { createMemoryJobQueue, defineJobs, type JobQueueCtx } from "@kamski-js/backend";
import { v, type Infer } from "@kamski-js/validation";
import type { CirculationState } from "./circulation.ts";
import type { Book, User } from "./data.ts";
import { dedupeStore } from "./job-dedupe.ts";
import type { MailOutboxStore, MailSender } from "@kamski-js/stores";
import {
  deliverOverdueNotices,
  planOverdueNotices,
  type OverdueNoticeRecord,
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
  notices: OverdueNoticeRecord[];
  outbox: MailOutboxStore;
  sendNotice: MailSender;
  today(): string;
  users: User[];
}

export const jobs = defineJobs({
  dedupeStore,
  jobs: {
    queueOverdueNotices: {
      handler: async (ctx: JobQueueCtx<JobsCtx, LibraryJobPayloads>) => {
        const queued = await planOverdueNotices(
          ctx.outbox,
          ctx.notices,
          ctx.circulation,
          ctx.books,
          ctx.users,
          ctx.today(),
        );
        for (const [index, notice] of queued.entries()) {
          await ctx.jobQueue.enqueue(
            "sendOverdueNotice",
            { noticeId: notice.id },
            { delayMs: index * 1000, idempotencyKey: notice.id },
          );
        }
      },
      payload: v.null(),
    },
    sendOverdueNotice: {
      handler: async (ctx: JobQueueCtx<JobsCtx, LibraryJobPayloads>, payload) => {
        const entries = await ctx.outbox.list();
        if (!entries.some((entry) => entry.idempotencyKey === payload.noticeId)) {
          throw new Error(`overdue notice ${payload.noticeId} is not in the outbox`);
        }
        const result = await deliverOverdueNotices(
          ctx.outbox,
          ctx.circulation,
          ctx.sendNotice,
          ctx.today(),
        );
        if (result.failed > 0 || result.dead > 0) {
          throw new Error("overdue notice delivery failed");
        }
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
  queue: {
    node: {
      producer: ({ ctx, jobs: declaredJobs }) =>
        createMemoryJobQueue({
          concurrency: 2,
          ctx,
          deadLetterRetainMs: 604_800_000,
          jobs: declaredJobs,
          maxPending: 1000,
        }),
      transport: "custom",
    },
    workers: {
      binding: "JOBS",
      consumer: { batchSize: 10, batchTimeoutMs: 5000, maxConcurrency: 5 },
      transport: "cloudflare",
    },
  },
  schedules: [
    {
      catchUp: "latest",
      cron: OVERDUE_NOTICES_CRON,
      id: "daily-overdue-notices",
      job: "queueOverdueNotices",
      overlap: "skip",
      payload: null,
      timeZone: "UTC",
    },
  ],
});
