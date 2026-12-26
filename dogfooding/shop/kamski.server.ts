import { defineServer, mutable, type ServerContext } from "@kamski-js/frontend";
import {
  type MailOutboxStore,
  type MailSender,
  type PasswordChangeStore,
  type PasswordResetStore,
  type RateLimitStore,
} from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { resolveSecret, type EndpointIdempotencyStore, type JobQueueCtx } from "@kamski-js/backend";
import { products, users, type Product, type User } from "./server/data.ts";
import { jobs, type ShopJobPayloads } from "./server/jobs.ts";
import { unconfiguredMailSender } from "./server/account-policy.ts";
import { passwordHasher, verifyCredentialPassword } from "./server/passwords.ts";
import type { SessionVersionCtx } from "./server/session-version.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { createShopDb, type ShopDb } from "./server/shop-db.ts";
import { paymentWebhookSecretSpec } from "./server/secrets.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";
import { bindIdempotencyEnv, createIdempotencyStore } from "./server/idempotency-store.ts";

export interface BaseCtx {
  counters: { noticeVisitors: number };
  db: ShopDb;
  mailOutbox: MailOutboxStore;
  paymentWebhookSecret: string;
  passwordChange: PasswordChangeStore;
  passwordReset: PasswordResetStore;
  idempotencyStore: EndpointIdempotencyStore;
  rateLimitStore: RateLimitStore;
  products: Product[];
  sendMail: MailSender;
  sessions: SessionManager<SessionData, SessionVersionCtx, true>;
  site: string | undefined;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export type AppCtx = JobQueueCtx<BaseCtx, ShopJobPayloads>;

export function createCtx(env?: unknown, server?: ServerContext): BaseCtx {
  bindSessionEnv(env);
  bindRateLimitEnv(env);
  bindIdempotencyEnv(env);
  const { db, mailOutbox, passwordChange, passwordReset } = createShopDb(env);
  const ctx: BaseCtx = {
    counters: mutable({ noticeVisitors: 0 }),
    db,
    mailOutbox,
    paymentWebhookSecret: resolveSecret(paymentWebhookSecretSpec, env),
    passwordChange,
    passwordReset,
    idempotencyStore: createIdempotencyStore(),
    rateLimitStore: createRateLimitStore(),
    products: mutable(products.map((product) => ({ ...product }))),
    sendMail: unconfiguredMailSender,
    sessions,
    site: server?.site,
    users: users.map((user) => ({ ...user })),
    verifyPassword: async (user, password) => {
      if (user !== undefined) {
        const credential = await db.credentialFor(user.id);
        if (credential !== undefined) {
          const verified = await passwordHasher.verify(password, credential.passwordHash);
          if (verified && passwordHasher.needsRehash(credential.passwordHash)) {
            await db.replacePasswordHash(
              user.id,
              credential.passwordHash,
              await passwordHasher.hash(password),
            );
          }
          return verified;
        }
      }
      return verifyCredentialPassword(user, password, env);
    },
  };
  return ctx;
}

export default defineServer<AppCtx>({ createCtx, jobs, pageCacheStore });
