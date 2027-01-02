import { defineServer, mutable, type ServerPlatform } from "@kamski-js/frontend";
import { type MailOutboxStore, type MailSender, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import {
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineObservability,
  type JobQueueCtx,
  type MemoryLogger,
  type MemoryMetrics,
  type MemoryTracer,
  type RequestCtx,
} from "@kamski-js/backend";
import { todayIso, type CirculationState } from "./server/circulation.ts";
import { seedCirculation } from "./server/circulation-seed.ts";
import { books, users, type Book, type User } from "./server/data.ts";
import type { NoticeMessage, OverdueNoticeRecord } from "./server/notifications.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";
import { bindDedupeEnv } from "./server/job-dedupe.ts";
import { bindMailOutboxEnv, createMailOutbox } from "./server/mail-outbox.ts";
import { jobs, type LibraryJobPayloads } from "./server/jobs.ts";
import { appBindings, appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

export interface BaseCtx {
  bindings: AppBindings;
  circulationLog: string[];
  books: Book[];
  circulation: CirculationState;
  env: AppEnv;
  notices: OverdueNoticeRecord[];
  observability: { logger: MemoryLogger; metrics: MemoryMetrics; tracer: MemoryTracer };
  outbox: MailOutboxStore;
  rateLimitStore: RateLimitStore;
  sendNotice: MailSender;
  sentMessages: NoticeMessage[];
  sessions: SessionManager<SessionData>;
  site: string | undefined;
  today(): string;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export type AppCtx = RequestCtx<JobQueueCtx<BaseCtx, LibraryJobPayloads>>;

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
  fixedToday?: string,
): Omit<BaseCtx, "bindings" | "env"> {
  const source = platformSource(platform);
  const options = { production: platform.production };
  bindSessionEnv(source, options);
  bindDedupeEnv(source, options);
  bindMailOutboxEnv(source, options);
  bindRateLimitEnv(source, options);
  const sentMessages = mutable<NoticeMessage[]>([]);
  const ctx: Omit<BaseCtx, "bindings" | "env"> = {
    books: books.map((book) => ({ ...book })),
    circulationLog: mutable<string[]>([]),
    circulation: mutable(seedCirculation(fixedToday ?? todayIso())),
    notices: mutable<OverdueNoticeRecord[]>([]),
    observability: {
      logger: createMemoryLogger(),
      metrics: createMemoryMetrics(),
      tracer: createMemoryTracer(),
    },
    outbox: createMailOutbox(source),
    rateLimitStore: createRateLimitStore(source),
    sendNotice: async (message) => {
      sentMessages.push({
        body: message.body,
        subject: message.subject,
        to: message.recipient,
      });
    },
    sentMessages,
    sessions,
    site: platform.site,
    today: () => fixedToday ?? todayIso(),
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) =>
      verifyCredentialPassword(user, password, source, platform.production),
  };
  return ctx;
}

export const hooks = defineObservability<AppCtx>({
  logger: (ctx) => ctx.observability.logger,
  metrics: (ctx) => ctx.observability.metrics,
  tracer: (ctx) => ctx.observability.tracer,
});

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({
  bindings: appBindings,
  createCtx,
  env: appEnv,
  hooks,
  jobs,
  pageCacheStore,
});
