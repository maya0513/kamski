import { defineServer, mutable, type DispatchHooks, type ServerPlatform } from "@kamski-js/frontend";
import {
  composeHooks,
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineHealth,
  defineLifecycle,
  defineObservability,
  type MemoryLogger,
  type MemoryMetrics,
  type MemoryTracer,
  type JobQueueCtx,
  type RequestCtx,
} from "@kamski-js/backend";
import { type SessionManager } from "@kamski-js/auth";
import { type RateLimitStore } from "@kamski-js/stores";

import type { AuditEntry } from "./server/audit.ts";
import { records, usersWithAdminEmail, type ConsoleRecord, type User } from "./server/data.ts";
import { appBindings, appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import {
  bindSessionEnv,
  sessions,
  type SessionData,
  type SessionVersionCtx,
} from "./server/sessions.ts";

import { bindAuthStateEnv } from "./server/auth-state.ts";
import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";
import { jobs, type AdminJobPayloads, type StatsSnapshot } from "./server/jobs.ts";
import type { StoredPasskey } from "./server/auth-skeleton.ts";
import { createMockOAuthState, type MockOAuthState } from "./server/mock-oauth-provider.ts";

export interface HookStats {
  errors: number;
  requests: number;
  responses: number;
}

export interface BaseCtx {
  auditLog: AuditEntry[];
  bindings: AppBindings;
  counters: { auditSeq: number; statusViews: number };
  env: AppEnv;
  rateLimitStore: RateLimitStore;
  hookStats: HookStats;
  mockOAuth: MockOAuthState;
  passkeys: Map<string, StoredPasskey>;
  statsSnapshot: { value: StatsSnapshot | null };
  observability: { logger: MemoryLogger; metrics: MemoryMetrics; tracer: MemoryTracer };
  records: ConsoleRecord[];
  responseLog: string[];
  sessions: SessionManager<SessionData, SessionVersionCtx, true>;
  site: string | undefined;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export type AppCtx = RequestCtx<JobQueueCtx<BaseCtx, AdminJobPayloads>>;

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<BaseCtx, "bindings" | "env"> {
  const source = platformSource(platform);
  const options = { production: platform.production };
  bindSessionEnv(source, options);
  bindAuthStateEnv(source, options);
  bindRateLimitEnv(source, options);
  const ctxUsers = usersWithAdminEmail(platform.env.ADMIN_EMAIL);
  const ctx: Omit<BaseCtx, "bindings" | "env"> = {
    auditLog: mutable<AuditEntry[]>([]),
    counters: mutable({ auditSeq: 0, statusViews: 0 }),
    hookStats: mutable({ errors: 0, requests: 0, responses: 0 }),
    mockOAuth: createMockOAuthState(),
    passkeys: new Map(),
    statsSnapshot: mutable({ value: null as StatsSnapshot | null }),
    observability: {
      logger: createMemoryLogger(),
      metrics: createMemoryMetrics(),
      tracer: createMemoryTracer(),
    },
    rateLimitStore: createRateLimitStore(source),
    records: mutable(records.map((record) => ({ ...record }))),
    responseLog: mutable<string[]>([]),
    sessions,
    site: platform.site,
    users: mutable(ctxUsers),
    verifyPassword: (user, password) =>
      verifyCredentialPassword(user, password, source, platform.production),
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

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({
  bindings: appBindings,
  createCtx,
  env: appEnv,
  health,
  hooks,
  jobs,
  lifecycle,
  pageCacheStore,
});
