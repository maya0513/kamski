import { defineServer, mutable, type ServerContext } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { type JobQueueCtx } from "@kamski-js/backend";
import { todayIso, type CirculationState } from "./server/circulation.ts";
import { seedCirculation } from "./server/circulation-seed.ts";
import { books, users, type Book, type User } from "./server/data.ts";
import {
  createNotificationOutbox,
  type NoticeMessage,
  type NotificationOutbox,
} from "./server/notifications.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";
import { bindDedupeEnv } from "./server/job-dedupe.ts";
import { jobs, type LibraryJobPayloads } from "./server/jobs.ts";

export interface BaseCtx {
  books: Book[];
  circulation: CirculationState;
  outbox: NotificationOutbox;
  rateLimitStore: RateLimitStore;
  sendNotice(message: NoticeMessage): Promise<void>;
  sentMessages: NoticeMessage[];
  sessions: SessionManager<SessionData>;
  site: string | undefined;
  today(): string;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export type AppCtx = JobQueueCtx<BaseCtx, LibraryJobPayloads>;

export function createCtx(
  env?: unknown,
  server?: ServerContext,
  fixedToday?: string,
): BaseCtx {
  bindSessionEnv(env);
  bindDedupeEnv(env);
  const sentMessages = mutable<NoticeMessage[]>([]);
  const ctx: BaseCtx = {
    books: books.map((book) => ({ ...book })),
    circulation: mutable(seedCirculation(fixedToday ?? todayIso())),
    outbox: mutable(createNotificationOutbox()),
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    sendNotice: async (message) => {
      sentMessages.push(message);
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
