import { v } from "@kamski-js/validation";
import { roleSchema } from "./auth.ts";
import type { Role } from "./data.ts";

export interface AuditEntry {
  action: string;
  actorId: string;
  actorRole: Role | "anonymous";
  at: string;
  detail: string;
  id: string;
  target: string;
}

export interface AuditSink {
  auditLog: AuditEntry[];
  counters: { auditSeq: number; statusViews: number };
}

export function recordAudit(
  ctx: AuditSink,
  actor: { id: string; role: Role | "anonymous" },
  action: string,
  target: string,
  detail: string,
): void {
  ctx.counters.auditSeq += 1;
  ctx.auditLog.push({
    action,
    actorId: actor.id,
    actorRole: actor.role,
    at: new Date().toISOString(),
    detail,
    id: `audit-${ctx.counters.auditSeq}`,
    target,
  });
}

export const auditEntryOutput = v.object({
  action: v.string(),
  actorId: v.string(),
  actorRole: v.union([roleSchema, v.literal("anonymous")]),
  at: v.string(),
  detail: v.string(),
  id: v.string(),
  target: v.string(),
});

export function auditPage(entries: AuditEntry[], page: number, perPage: number) {
  const newestFirst = [...entries].reverse();
  const start = (page - 1) * perPage;
  return {
    items: newestFirst.slice(start, start + perPage),
    page,
    perPage,
    total: entries.length,
    totalPages: Math.ceil(entries.length / perPage),
  };
}

export const auditPageOutput = v.object({
  items: v.array(auditEntryOutput),
  page: v.number(),
  perPage: v.number(),
  total: v.number(),
  totalPages: v.number(),
});

export const auditPageQuery = v.object({
  page: v.optional(v.coerce.number({ int: true, min: 1 })),
  perPage: v.optional(v.coerce.number({ int: true, max: 50, min: 1 })),
});

function csvCell(value: string): string {
  const neutralized = /^\s*[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return /[",\n]/u.test(neutralized)
    ? `"${neutralized.replaceAll('"', '""')}"`
    : neutralized;
}

export function auditCsv(entries: AuditEntry[]): string {
  const rows = entries.map((entry) =>
    [entry.id, entry.at, entry.actorId, entry.actorRole, entry.action, entry.target, entry.detail]
      .map(csvCell)
      .join(","),
  );
  return ["id,at,actor_id,actor_role,action,target,detail", ...rows].join("\n") + "\n";
}
