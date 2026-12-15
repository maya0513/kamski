import { defineJobs } from "@kamski-js/backend";

export interface StatsSnapshot {
  auditEntries: number;
  computedAt: string;
  records: number;
  users: number;
}

export interface JobsCtx {
  auditLog: unknown[];
  records: unknown[];
  statsSnapshot: StatsSnapshot | null;
  users: unknown[];
}

export const jobs = defineJobs<JobsCtx>({
  jobs: {
    pruneAuditLog: {
      handler: (ctx, payload: { keep: number }) => {
        ctx.auditLog.splice(0, Math.max(0, ctx.auditLog.length - payload.keep));
      },
      maxAttempts: 2,
      retryDelayMs: 100,
    },
    recomputeStats: (ctx) => {
      ctx.statsSnapshot = {
        auditEntries: ctx.auditLog.length,
        computedAt: new Date().toISOString(),
        records: ctx.records.length,
        users: ctx.users.length,
      };
    },
  },
  schedules: [{ cron: "0 * * * *", job: "recomputeStats" }],
});
