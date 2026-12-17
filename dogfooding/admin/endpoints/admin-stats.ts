import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { adminRequirement, sessionRequirement } from "../server/auth.ts";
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
      snapshot: v.union([
        v.object({
          auditEntries: v.number(),
          computedAt: v.string(),
          records: v.number(),
          users: v.number(),
        }),
        v.null(),
      ]),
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
    snapshot: ctx.statsSnapshot.value,
    users: ctx.users.length,
  }),
);
