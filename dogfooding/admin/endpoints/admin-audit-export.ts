import { csv, defineEndpoint } from "@kamski-js/backend";
import { recordAudit, type AuditEntry } from "../server/audit.ts";
import { adminRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, adminRequirement] },
    method: "GET",
    output: csv<AuditEntry>(
      [
        { name: "id", value: (entry) => entry.id },
        { name: "at", value: (entry) => entry.at },
        { name: "actor_id", value: (entry) => entry.actorId },
        { name: "actor_role", value: (entry) => entry.actorRole },
        { name: "action", value: (entry) => entry.action },
        { name: "target", value: (entry) => entry.target },
        { name: "detail", value: (entry) => entry.detail },
      ],
      { filename: "audit-log.csv" },
    ),
    path: "/api/admin/audit/export",
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => {
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "audit.export",
      "audit-log",
      `${ctx.auditLog.length} entries`,
    );
    return ctx.auditLog;
  },
);
