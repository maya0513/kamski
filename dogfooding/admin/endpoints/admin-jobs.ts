import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    input: { body: v.object({ job: v.union([v.literal("recomputeStats"), v.literal("pruneAuditLog")]) }) },
    method: "POST",
    output: v.object({ id: v.string(), job: v.string() }),
    path: "/api/admin/jobs",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const payload = input.body.job === "pruneAuditLog" ? { keep: 100 } : undefined;
    const { id } = await ctx.jobQueue.enqueue(input.body.job, payload);
    return { id, job: input.body.job };
  },
);
