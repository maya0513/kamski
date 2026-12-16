import { defineServer } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type SessionManager } from "@kamski-js/auth";
import { todayIso, type CirculationState } from "./server/circulation.ts";
import { seedCirculation } from "./server/circulation-seed.ts";
import { books, users, type Book, type User } from "./server/data.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

import { pageCacheStore } from "./server/page-cache-store.ts";

class Circulation implements CirculationState {
  public counters: CirculationState["counters"];
  public loans: CirculationState["loans"];
  public reservations: CirculationState["reservations"];
  public constructor(state: CirculationState) {
    this.counters = state.counters;
    this.loans = state.loans;
    this.reservations = state.reservations;
  }
}

export interface AppCtx {
  books: Book[];
  circulation: CirculationState;
  rateLimitStore: RateLimitStore;
  sessions: SessionManager<SessionData>;
  today(): string;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
}

export function createCtx(env?: unknown, fixedToday?: string): AppCtx {
  bindSessionEnv(env);
  return {
    books: books.map((book) => ({ ...book })),
    circulation: new Circulation(seedCirculation(fixedToday ?? todayIso())),
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    sessions,
    today: () => fixedToday ?? todayIso(),
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx, pageCacheStore });
