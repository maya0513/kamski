import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { todayIso, type CirculationState } from "./circulation.ts";
import { seedCirculation } from "./circulation-seed.ts";
import { books, users, type Book, type User } from "./data.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.ts";
import { verifyCredentialPassword } from "./passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

import { pageCacheStore } from "./page-cache-store.ts";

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
