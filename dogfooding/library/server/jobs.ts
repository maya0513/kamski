import { defineJobs, type JobQueue } from "@kamski-js/backend";
import type { CirculationState } from "./circulation.ts";
import type { Book, User } from "./data.ts";
import {
  deliverOverdueNotice,
  planOverdueNotices,
  type NotificationOutbox,
  type NoticeSender,
} from "./notifications.ts";

export const OVERDUE_NOTICES_CRON = "0 9 * * *";

export interface JobsCtx {
  books: Book[];
  circulation: CirculationState;
  jobQueue: JobQueue;
  outbox: NotificationOutbox;
  sendNotice: NoticeSender;
  today(): string;
  users: User[];
}

export const jobs = defineJobs<JobsCtx>({
  jobs: {
    queueOverdueNotices: async (ctx) => {
      const queued = planOverdueNotices(
        ctx.outbox,
        ctx.circulation,
        ctx.books,
        ctx.users,
        ctx.today(),
      );
      for (const notice of queued) {
        await ctx.jobQueue.enqueue("sendOverdueNotice", { noticeId: notice.id }, { id: notice.id });
      }
    },
    sendOverdueNotice: {
      handler: async (ctx, payload: { noticeId: string }) => {
        if (typeof payload?.noticeId !== "string" || payload.noticeId === "") {
          throw new Error("sendOverdueNotice payload must carry a noticeId");
        }
        await deliverOverdueNotice(
          ctx.outbox,
          ctx.circulation,
          payload.noticeId,
          ctx.sendNotice,
          ctx.today(),
        );
      },
      maxAttempts: 3,
      retryDelayMs: 500,
    },
  },
  schedules: [{ cron: OVERDUE_NOTICES_CRON, job: "queueOverdueNotices" }],
});
