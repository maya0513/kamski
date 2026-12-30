import { defineServer, mutable, type ServerPlatform } from "@kamski-js/frontend";
import { type RateLimitStore } from "@kamski-js/stores";
import { type ObjectStore } from "@kamski-js/backend";
import { type SessionManager } from "@kamski-js/auth";
import { seedPosts, users, type PhotoPost, type User } from "./server/data.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { bindPhotoEnv, createPhotoStore } from "./server/storage.ts";
import { bindRateLimitEnv, createRateLimitStore } from "./server/rate-limit-store.ts";
import { appBindings, appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

export interface AppCtx {
  bindings: AppBindings;
  env: AppEnv;
  rateLimitStore: RateLimitStore;
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
  posts: PhotoPost[];
  photos: ObjectStore;
  counters: { nextBatchSeq: number; nextPostSeq: number };
}

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<AppCtx, "bindings" | "env"> {
  const source = platformSource(platform);
  const options = { production: platform.production };
  bindSessionEnv(source, options);
  bindPhotoEnv(source, options);
  bindRateLimitEnv(source, options);
  return {
    rateLimitStore: createRateLimitStore(source),
    counters: mutable({ nextBatchSeq: 1, nextPostSeq: seedPosts.length + 1 }),
    photos: createPhotoStore(),
    posts: mutable(seedPosts.map((post) => ({ ...post }))),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) =>
      verifyCredentialPassword(user, password, source, platform.production),
  };
}

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({ bindings: appBindings, createCtx, env: appEnv });
