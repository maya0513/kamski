import { defineEndpoint, v } from "@kamski-js/backend";
import { adminRequirement, sessionRequirement } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, adminRequirement] },
    method: "GET",
    output: v.object({
      auditEntries: v.number(),
      errors: v.number(),
      log: v.array(v.string()),
      records: v.number(),
      requests: v.number(),
      responses: v.number(),
      users: v.number(),
    }),
    path: "/api/admin/stats",
  },
  (_input, ctx: Readonly<AppCtx>) => ({
    auditEntries: ctx.auditLog.length,
    errors: ctx.hookStats.errors,
    log: [...ctx.responseLog],
    records: ctx.records.length,
    requests: ctx.hookStats.requests,
    responses: ctx.hookStats.responses,
    users: ctx.users.length,
  }),
);
