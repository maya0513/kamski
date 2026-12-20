import { defineJobs } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { drainOutbox, type SendMail } from "./mail-outbox.ts";
import type { ShopDb } from "./shop-db-core.ts";

export interface JobsCtx {
  db: ShopDb;
  sendMail: SendMail;
}

export type ShopJobPayloads = { deliverMail: null };

export const jobs = defineJobs({
  jobs: {
    deliverMail: {
      handler: async (ctx: JobsCtx) => {
        await drainOutbox(ctx.db, ctx.sendMail);
      },
      payload: v.null(),
    },
  },
  queue: {
    node: { concurrency: 1, maxPending: 10, transport: "memory" },
    workers: {
      binding: "JOBS",
      consumer: { batchSize: 1, maxConcurrency: 1 },
      transport: "cloudflare",
    },
  },
  schedules: [
    {
      cron: "* * * * *",
      id: "mail-outbox",
      job: "deliverMail",
      overlap: "skip",
      payload: null,
      timeZone: "UTC",
    },
  ],
});
