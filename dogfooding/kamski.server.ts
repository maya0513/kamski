import type { SessionManager } from "@kamski-js/backend";
import type { CspNonce, RuntimeHooks } from "@kamski-js/frontend";
import { nonceFor } from "./lib/csp.ts";
import {
  articles,
  products,
  specimens,
  users,
  type Appraisal,
  type Article,
  type Order,
  type Product,
  type Specimen,
  type User,
} from "./data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

export { pageCacheStore } from "./page-cache-store.ts";

export interface HookStats {
  requests: number;
  responses: number;
  errors: number;
}

export interface AppCtx {
  sessions: SessionManager<SessionData>;
  hookStats: HookStats;
  responseLog: string[];
  users: User[];
  specimens: Specimen[];
  products: Product[];
  articles: Article[];
  orders: Order[];
  appraisals: Appraisal[];
  counters: { digVisitors: number; nextAppraisalSeq: number; nextOrderSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    hookStats: { errors: 0, requests: 0, responses: 0 },
    responseLog: [],
    sessions,
    users: users.map((user) => ({ ...user })),
    specimens: specimens.map((specimen) => ({ ...specimen })),
    products: products.map((product) => ({ ...product })),
    articles: articles.map((article) => ({ ...article })),
    orders: [],
    appraisals: [],
    counters: { digVisitors: 0, nextAppraisalSeq: 1, nextOrderSeq: 1 },
  };
}

function logLine(ctx: AppCtx, line: string): void {
  ctx.responseLog.unshift(line);
  if (ctx.responseLog.length > 30) {
    ctx.responseLog.pop();
  }
}

export const hooks: RuntimeHooks<AppCtx> = {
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

export const cspNonce: CspNonce = (request) => nonceFor(request);
