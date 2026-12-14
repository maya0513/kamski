import { defineEndpoint } from "@kamski-js/backend";
import { auditPage, auditPageOutput, auditPageQuery } from "../server/audit.ts";
import { adminRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, adminRequirement] },
    input: { query: auditPageQuery },
    method: "GET",
    output: auditPageOutput,
    path: "/api/admin/audit",
  },
  (input, ctx: Readonly<AppCtx>) =>
    auditPage(ctx.auditLog, input.query.page ?? 1, input.query.perPage ?? 10),
);
