import { defineServer, mutable, type ServerContext } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { type JobQueue } from "@kamski-js/backend";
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
import { bindJobEnv, createJobQueue } from "./server/job-queue.ts";
import { jobs, type LibraryJobPayloads } from "./server/jobs.ts";

export interface AppCtx {
  books: Book[];
  circulation: CirculationState;
  jobQueue: JobQueue<LibraryJobPayloads>;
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

export function createCtx(env?: unknown, server?: ServerContext, fixedToday?: string): AppCtx {
  bindSessionEnv(env);
  bindJobEnv(env);
  const sentMessages = mutable<NoticeMessage[]>([]);
  const ctx: AppCtx = {
    books: books.map((book) => ({ ...book })),
    circulation: mutable(seedCirculation(fixedToday ?? todayIso())),
    jobQueue: createJobQueue(() => ctx),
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
