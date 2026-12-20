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
  schedules: [{ cron: "* * * * *", job: "deliverMail", payload: null, timeZone: "UTC" }],
});
