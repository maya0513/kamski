import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { seedPosts, users, type PhotoPost, type User } from "./data.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.ts";
import { verifyCredentialPassword } from "./passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.ts";

export interface AppCtx {
  loginRateLimiter: LoginRateLimiter;
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
  posts: PhotoPost[];
  photoBytes: Map<string, { bytes: Uint8Array; format: "jpeg" | "png" }>;
  counters: { nextBatchSeq: number; nextPostSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    loginRateLimiter: createLoginRateLimiter(),
    counters: { nextBatchSeq: 1, nextPostSeq: seedPosts.length + 1 },
    photoBytes: new Map(),
    posts: seedPosts.map((post) => ({ ...post })),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx });
