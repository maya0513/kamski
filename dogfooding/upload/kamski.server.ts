import type { SessionManager } from "@kamski-js/backend";
import { seedPosts, users, type PhotoPost, type User } from "./data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

export interface AppCtx {
  sessions: SessionManager<SessionData>;
  users: User[];
  posts: PhotoPost[];
  counters: { nextPostSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    counters: { nextPostSeq: seedPosts.length + 1 },
    posts: seedPosts.map((post) => ({ ...post })),
    sessions,
    users: users.map((user) => ({ ...user })),
  };
}
