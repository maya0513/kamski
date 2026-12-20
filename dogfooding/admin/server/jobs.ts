import { defineJobs } from "@kamski-js/backend";
import { v, type Infer } from "@kamski-js/validation";

export interface StatsSnapshot {
  auditEntries: number;
  computedAt: string;
  records: number;
  users: number;
}

export interface JobsCtx {
  auditLog: unknown[];
  records: unknown[];
  statsSnapshot: { value: StatsSnapshot | null };
  users: unknown[];
}

const pruneAuditLogPayload = v.object({ keep: v.number({ int: true, min: 0 }) });

export type AdminJobPayloads = {
  pruneAuditLog: Infer<typeof pruneAuditLogPayload>;
  recomputeStats: null;
};

export const jobs = defineJobs({
  jobs: {
    pruneAuditLog: {
      handler: (ctx: JobsCtx, payload) => {
        ctx.auditLog.splice(0, Math.max(0, ctx.auditLog.length - payload.keep));
      },
      maxAttempts: 2,
      payload: pruneAuditLogPayload,
      retryDelayMs: 100,
    },
    recomputeStats: {
      handler: (ctx: JobsCtx) => {
        ctx.statsSnapshot.value = {
          auditEntries: ctx.auditLog.length,
          computedAt: new Date().toISOString(),
          records: ctx.records.length,
          users: ctx.users.length,
        };
      },
      payload: v.null(),
    },
  },
  schedules: [{ cron: "0 * * * *", job: "recomputeStats", payload: null, timeZone: "UTC" }],
});
