import { defineJobs } from "@kamski-js/backend";
import { drainOutbox, type SendMail } from "./mail-outbox.ts";
import type { ShopDb } from "./shop-db-core.ts";

export interface JobsCtx {
  db: ShopDb;
  sendMail: SendMail;
}

export const jobs = defineJobs<JobsCtx>({
  jobs: {
    deliverMail: async (ctx) => {
      await drainOutbox(ctx.db, ctx.sendMail);
    },
  },
  schedules: [{ cron: "* * * * *", job: "deliverMail" }],
});
