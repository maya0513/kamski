import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { seedPosts, users, type PhotoPost, type User } from "./data.server.ts";
import { createLoginRateLimiter, type LoginRateLimiter } from "./login-rate-limit.server.ts";
import { verifyCredentialPassword } from "./passwords.server.ts";
import { bindSessionEnv, sessions, type SessionData } from "./sessions.server.ts";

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
