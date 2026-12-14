import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { todayIso, type CirculationState } from "./circulation.server.ts";
import { seedCirculation } from "./circulation-seed.server.ts";
import { books, users, type Book, type User } from "./data.server.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.server.ts";
import { verifyCredentialPassword } from "./passwords.server.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.server.ts";

import { pageCacheStore } from "./page-cache-store.server.ts";

export interface AppCtx {
  books: Book[];
  circulation: CirculationState;
  loginRateLimiter: LoginRateLimiter;
  sessions: SessionManager<SessionData>;
  today(): string;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown, fixedToday?: string): AppCtx {
  bindSessionEnv(env);
  return {
    books: books.map((book) => ({ ...book })),
    circulation: seedCirculation(fixedToday ?? todayIso()),
    loginRateLimiter: createLoginRateLimiter(),
    sessions,
    today: () => fixedToday ?? todayIso(),
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
