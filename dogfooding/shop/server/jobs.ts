import { defineJobs } from "@kamski-js/backend";
import { relayMailOutbox, type MailOutboxStore, type MailSender } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { mailOutboxPolicy } from "./account-policy.ts";

export interface JobsCtx {
  mailOutbox: MailOutboxStore;
  sendMail: MailSender;
}

export type ShopJobPayloads = { deliverMail: null };

export const jobs = defineJobs({
  jobs: {
    deliverMail: {
      handler: async (ctx: JobsCtx) => {
        await relayMailOutbox(ctx.mailOutbox, ctx.sendMail, mailOutboxPolicy);
      },
      payload: v.null(),
    },
  },
  queue: {
    node: { concurrency: 1, maxPending: 10, transport: "memory" },
    workers: {
      binding: "JOBS",
      consumer: { batchSize: 1, deadLetterQueue: false, maxConcurrency: 1 },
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
