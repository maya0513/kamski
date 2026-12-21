import {
  paginateQuery,
  paginatedOutput,
  paginationQuery,
  type PaginationQuery,
} from "@kamski-js/backend";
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

export function auditPage(entries: AuditEntry[], query: PaginationQuery) {
  return paginateQuery([...entries].reverse(), query, { defaultPerPage: 10, maxPerPage: 50 });
}

export const auditPageOutput = paginatedOutput(auditEntryOutput);

export const auditPageQuery = v.object(paginationQuery({ defaultPerPage: 10, maxPerPage: 50 }));
