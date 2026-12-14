import { defineEndpoint } from "@kamski-js/backend";
import { auditPage, auditPageOutput, auditPageQuery } from "../server/audit.ts";
import { memberRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, memberRequirement] },
    input: { query: auditPageQuery },
    method: "GET",
    output: auditPageOutput,
    path: "/api/audit",
  },
  (input, ctx: Readonly<AppCtx>, [session]) =>
    auditPage(
      ctx.auditLog.filter((entry) => entry.actorId === session.data.userId),
      input.query.page ?? 1,
      input.query.perPage ?? 10,
    ),
);
