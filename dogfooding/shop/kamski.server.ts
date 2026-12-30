import { defineServer, mutable, type ServerPlatform } from "@kamski-js/frontend";
import {
  type MailOutboxStore,
  type MailSender,
  type PasswordChangeStore,
  type PasswordResetStore,
  type RateLimitStore,
} from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import type { EndpointIdempotencyStore, JobQueueCtx } from "@kamski-js/backend";
import { products, users, type Product, type User } from "./server/data.ts";
import { jobs, type ShopJobPayloads } from "./server/jobs.ts";
import { unconfiguredMailSender } from "./server/account-policy.ts";
import { passwordHasher, verifyCredentialPassword } from "./server/passwords.ts";
import type { SessionVersionCtx } from "./server/session-version.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { createShopDb, type ShopDb } from "./server/shop-db.ts";
import { appBindings, appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";
import { bindIdempotencyEnv, createIdempotencyStore } from "./server/idempotency-store.ts";

export interface BaseCtx {
  bindings: AppBindings;
  counters: { noticeVisitors: number };
  db: ShopDb;
  env: AppEnv;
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

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<BaseCtx, "bindings" | "env"> {
  const source = platformSource(platform);
  const options = { production: platform.production };
  bindSessionEnv(source, options);
  bindRateLimitEnv(source, options);
  bindIdempotencyEnv(source, options);
  const { db, mailOutbox, passwordChange, passwordReset } = createShopDb(source);
  const ctx: Omit<BaseCtx, "bindings" | "env"> = {
    counters: mutable({ noticeVisitors: 0 }),
    db,
    mailOutbox,
    paymentWebhookSecret: platform.env.PAYMENT_WEBHOOK_SECRET,
    passwordChange,
    passwordReset,
    idempotencyStore: createIdempotencyStore(source),
    rateLimitStore: createRateLimitStore(source),
    products: mutable(products.map((product) => ({ ...product }))),
    sendMail: unconfiguredMailSender,
    sessions,
    site: platform.site,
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
      return verifyCredentialPassword(user, password, source, platform.production);
    },
  };
  return ctx;
}

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({
  bindings: appBindings,
  createCtx,
  env: appEnv,
  jobs,
  pageCacheStore,
});
