import { defineServer, mutable, type ServerContext } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { type JobQueue } from "@kamski-js/backend";
import { products, users, type Product, type User } from "./server/data.ts";
import { bindJobEnv, createJobQueue } from "./server/job-queue.ts";
import { jobs, type ShopJobPayloads } from "./server/jobs.ts";
import { unconfiguredMailSender, type SendMail } from "./server/mail-outbox.ts";
import { verifyCredentialPassword, verifyPassword } from "./server/passwords.ts";
import { bindAuthVersionLookup, INITIAL_AUTH_VERSION } from "./server/session-version.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { createShopDb, type ShopDb } from "./server/shop-db.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";

export interface AppCtx {
  counters: { noticeVisitors: number };
  db: ShopDb;
  jobQueue: JobQueue<ShopJobPayloads>;
  rateLimitStore: RateLimitStore;
  products: Product[];
  sendMail: SendMail;
  sessions: SessionManager<SessionData>;
  site: string | undefined;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown, server?: ServerContext): AppCtx {
  bindSessionEnv(env);
  bindJobEnv(env);
  const db = createShopDb(env);
  const ctxUsers = users.map((user) => ({ ...user }));
  bindAuthVersionLookup(async (userId) => {
    if (!ctxUsers.some((user) => user.id === userId)) {
      return Number.POSITIVE_INFINITY;
    }
    const credential = await db.credentialFor(userId);
    return credential?.authVersion ?? INITIAL_AUTH_VERSION;
  });
  const ctx: AppCtx = {
    counters: mutable({ noticeVisitors: 0 }),
    db,
    jobQueue: createJobQueue(() => ctx),
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    products: mutable(products.map((product) => ({ ...product }))),
    sendMail: unconfiguredMailSender,
    sessions,
    site: server?.site,
    users: ctxUsers,
    verifyPassword: async (user, password) => {
      if (user !== undefined) {
        const credential = await db.credentialFor(user.id);
        if (credential !== undefined) {
          return verifyPassword(password, credential.passwordHash);
        }
      }
      return verifyCredentialPassword(user, password, env);
    },
  };
  return ctx;
}

export default defineServer<AppCtx>({ createCtx, jobs, pageCacheStore });
