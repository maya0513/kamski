import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { csrfRequirement, librarianRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, librarianRequirement] },
    invalidates: [],
    method: "POST",
    output: v.object({ id: v.string(), job: v.literal("queueOverdueNotices") }),
    path: "/api/desk/overdue-notices",
  },
  async (_input, ctx: Readonly<AppCtx>) => {
    const { id } = await ctx.jobQueue.enqueue("queueOverdueNotices", null);
    return { id, job: "queueOverdueNotices" as const };
  },
);
