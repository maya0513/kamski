import { defineServer, mutable, type ServerContext } from "@kamski-js/frontend";
import { type MailOutboxStore, type MailSender, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { type JobQueueCtx } from "@kamski-js/backend";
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

export interface BaseCtx {
  books: Book[];
  circulation: CirculationState;
  notices: OverdueNoticeRecord[];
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

export type AppCtx = JobQueueCtx<BaseCtx, LibraryJobPayloads>;

export function createCtx(env?: unknown, server?: ServerContext, fixedToday?: string): BaseCtx {
  bindSessionEnv(env);
  bindDedupeEnv(env);
  bindMailOutboxEnv(env);
  bindRateLimitEnv(env);
  const sentMessages = mutable<NoticeMessage[]>([]);
  const ctx: BaseCtx = {
    books: books.map((book) => ({ ...book })),
    circulation: mutable(seedCirculation(fixedToday ?? todayIso())),
    notices: mutable<OverdueNoticeRecord[]>([]),
    outbox: createMailOutbox(),
    rateLimitStore: createRateLimitStore(),
    sendNotice: async (message) => {
      sentMessages.push({
        body: message.body,
        subject: message.subject,
        to: message.recipient,
      });
    },
    sentMessages,
    sessions,
    site: server?.site,
    today: () => fixedToday ?? todayIso(),
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
  return ctx;
}

export default defineServer<AppCtx>({ createCtx, jobs, pageCacheStore });
