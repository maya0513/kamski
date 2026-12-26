import { defineServer, mutable } from "@kamski-js/frontend";
import { type RateLimitStore } from "@kamski-js/stores";
import { type ObjectStore } from "@kamski-js/backend";
import { type SessionManager } from "@kamski-js/auth";
import { seedPosts, users, type PhotoPost, type User } from "./server/data.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { bindPhotoEnv, createPhotoStore } from "./server/storage.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";

export interface AppCtx {
  rateLimitStore: RateLimitStore;
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
  posts: PhotoPost[];
  photos: ObjectStore;
  counters: { nextBatchSeq: number; nextPostSeq: number };
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  bindPhotoEnv(env);
  bindRateLimitEnv(env);
  return {
    rateLimitStore: createRateLimitStore(),
    counters: mutable({ nextBatchSeq: 1, nextPostSeq: seedPosts.length + 1 }),
    photos: createPhotoStore(),
    posts: mutable(seedPosts.map((post) => ({ ...post }))),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx });
