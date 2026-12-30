import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    errors: {
      400: v.object({ error: v.literal("unknown_job") }),
    },
    input: { body: v.object({ job: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ id: v.string(), job: v.string() }),
    path: "/api/admin/jobs",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    switch (input.body.job) {
      case "pruneAuditLog": {
        const { id } = await ctx.jobQueue.enqueue("pruneAuditLog", { keep: 100 });
        return { id, job: input.body.job };
      }
      case "recomputeStats": {
        const { id } = await ctx.jobQueue.enqueue("recomputeStats", null);
        return { id, job: input.body.job };
      }
      default:
        return json(400, { error: "unknown_job" });
    }
  },
);
