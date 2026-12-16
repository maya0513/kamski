import { defineServer, type DispatchHooks } from "@kamski-js/frontend";
import { composeHooks, createMemoryLogger, createMemoryMetrics, createMemoryTracer, defineHealth, defineLifecycle, defineObservability, type MemoryLogger, type MemoryMetrics, type MemoryTracer, type JobQueue } from "@kamski-js/backend";
import { type SessionManager } from "@kamski-js/auth";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";

import type { AuditEntry } from "./server/audit.ts";
import { records, users, type ConsoleRecord, type User } from "./server/data.ts";
import { appEnv, bindAppEnv, type AppEnv } from "./server/env.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, bindSessionUsers, sessions, type SessionData } from "./server/sessions.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindJobEnv, createJobQueue } from "./server/job-queue.ts";
import { jobs, type StatsSnapshot } from "./server/jobs.ts";
import type { StoredPasskey } from "./server/auth-skeleton.ts";

export class HookStats {
  public errors = 0;
  public requests = 0;
  public responses = 0;
}

class Counters {
  public auditSeq = 0;
  public statusViews = 0;
}

class MutableList<T> extends Array<T> {
  public constructor(items: readonly T[] | number) {
    super();
    if (typeof items === "number") {
      this.length = items;
    } else {
      this.push(...items);
    }
  }
}

class StatsSnapshotHolder {
  public value: StatsSnapshot | null = null;
}

export interface AppCtx {
  auditLog: AuditEntry[];
  counters: Counters;
  env: AppEnv;
  rateLimitStore: RateLimitStore;
  hookStats: HookStats;
  jobQueue: JobQueue;
  passkeys: Map<string, StoredPasskey>;
  statsSnapshot: StatsSnapshotHolder;
  observability: { logger: MemoryLogger; metrics: MemoryMetrics; tracer: MemoryTracer };
  records: ConsoleRecord[];
  responseLog: string[];
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  bindAppEnv(env);
  bindJobEnv(env);
  const ctxUsers = users.map((user) => ({ ...user }));
  bindSessionUsers(ctxUsers);
  const ctx: AppCtx = {
    auditLog: new MutableList<AuditEntry>([]),
    counters: new Counters(),
    get env(): AppEnv {
      return appEnv();
    },
    hookStats: new HookStats(),
    jobQueue: createJobQueue(() => ctx),
    passkeys: new Map(),
    statsSnapshot: new StatsSnapshotHolder(),
    observability: {
      logger: createMemoryLogger(),
      metrics: createMemoryMetrics(),
      tracer: createMemoryTracer(),
    },
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    records: new MutableList(records.map((record) => ({ ...record }))),
    responseLog: new MutableList<string>([]),
    sessions,
    users: new MutableList(ctxUsers),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
  return ctx;
}

function logLine(ctx: AppCtx, line: string): void {
  ctx.responseLog.unshift(line);
  if (ctx.responseLog.length > 30) {
    ctx.responseLog.pop();
  }
}

const appHooks: DispatchHooks<AppCtx> = {
  onError: (_error, request, ctx) => {
    ctx.hookStats.errors += 1;
    logLine(ctx, `ERROR ${request.method} ${new URL(request.url).pathname}`);
  },
  onRequest: (_request, ctx) => {
    ctx.hookStats.requests += 1;
  },
  onResponse: (response, request, ctx) => {
    ctx.hookStats.responses += 1;
    logLine(ctx, `${request.method} ${new URL(request.url).pathname} -> ${response.status}`);
  },
};

const hooks = composeHooks(
  defineObservability<AppCtx>({
    logger: (ctx) => ctx.observability.logger,
    metrics: (ctx) => ctx.observability.metrics,
    tracer: (ctx) => ctx.observability.tracer,
  }),
  appHooks,
);

const lifecycle = defineLifecycle({ drainTimeoutMs: 5000 });
const health = defineHealth<AppCtx>({
  checks: {
    records: (ctx) => ctx.records.length > 0,
    users: (ctx) => ctx.users.length > 0,
  },
  lifecycle,
});

export default defineServer<AppCtx>({ createCtx, health, hooks, jobs, lifecycle, pageCacheStore });
