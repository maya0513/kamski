import { defineEndpoint, raw } from "@kamski-js/backend";
import { auditCsv, recordAudit } from "../audit.server.ts";
import { adminRequirement, sessionRequirement } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, adminRequirement] },
    method: "GET",
    output: raw("text/csv; charset=utf-8"),
    path: "/api/admin/audit/export",
    responseHeaders: {
      "content-disposition": { description: "Download file name.", required: true },
    },
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => {
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "audit.export",
      "audit-log",
      `${ctx.auditLog.length} entries`,
    );
    return new Response(auditCsv(ctx.auditLog), {
      headers: {
        "content-disposition": 'attachment; filename="audit-log.csv"',
        "content-type": "text/csv; charset=utf-8",
      },
    });
  },
);
