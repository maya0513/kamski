import type { SessionManager } from "@kamski-js/backend";
import type { RuntimeHooks } from "@kamski-js/frontend";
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
import { sessions, type SessionData } from "./sessions.ts";

export interface AppCtx {
  sessions: SessionManager<SessionData>;
  users: User[];
  specimens: Specimen[];
  products: Product[];
  articles: Article[];
  orders: Order[];
  appraisals: Appraisal[];
  digVisitors: number;
  nextOrderSeq: number;
  nextAppraisalSeq: number;
}

export function createCtx(): AppCtx {
  return {
    sessions,
    users: users.map((user) => ({ ...user })),
    specimens: specimens.map((specimen) => ({ ...specimen })),
    products: products.map((product) => ({ ...product })),
    articles: articles.map((article) => ({ ...article })),
    orders: [],
    appraisals: [],
    digVisitors: 0,
    nextOrderSeq: 1,
    nextAppraisalSeq: 1,
  };
}

export interface HookStats {
  requests: number;
  responses: number;
  errors: number;
}

export const hookStats: HookStats = { errors: 0, requests: 0, responses: 0 };

export const responseLog: string[] = [];

function logLine(line: string): void {
  responseLog.unshift(line);
  if (responseLog.length > 30) {
    responseLog.pop();
  }
}

export const hooks: RuntimeHooks = {
  onError: (_error, request) => {
    hookStats.errors += 1;
    logLine(`ERROR ${request.method} ${new URL(request.url).pathname}`);
  },
  onRequest: () => {
    hookStats.requests += 1;
  },
  onResponse: (response, request) => {
    hookStats.responses += 1;
    logLine(`${request.method} ${new URL(request.url).pathname} -> ${response.status}`);
  },
};
