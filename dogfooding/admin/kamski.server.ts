import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import type { DispatchHooks } from "@kamski-js/frontend";
import type { AuditEntry } from "./audit.server.ts";
import { records, users, type ConsoleRecord, type User } from "./data.server.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.server.ts";
import { verifyCredentialPassword } from "./passwords.server.ts";
import { bindSessionEnv, bindSessionUsers, sessions, type SessionData } from "./sessions.server.ts";

import { pageCacheStore } from "./page-cache-store.server.ts";

export interface HookStats {
  errors: number;
  requests: number;
  responses: number;
}

export interface AppCtx {
  auditLog: AuditEntry[];
  counters: { auditSeq: number; statusViews: number };
  loginRateLimiter: LoginRateLimiter;
  hookStats: HookStats;
  records: ConsoleRecord[];
  responseLog: string[];
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  const ctxUsers = users.map((user) => ({ ...user }));
  bindSessionUsers(ctxUsers);
  return {
    auditLog: [],
    counters: { auditSeq: 0, statusViews: 0 },
    hookStats: { errors: 0, requests: 0, responses: 0 },
    loginRateLimiter: createLoginRateLimiter(),
    records: records.map((record) => ({ ...record })),
    responseLog: [],
    sessions,
    users: ctxUsers,
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

function logLine(ctx: AppCtx, line: string): void {
  ctx.responseLog.unshift(line);
  if (ctx.responseLog.length > 30) {
    ctx.responseLog.pop();
  }
}

const hooks: DispatchHooks<AppCtx> = {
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

export default defineServer<AppCtx>({ createCtx, hooks, pageCacheStore });
