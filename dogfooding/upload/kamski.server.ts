import { defineServer } from "@kamski-js/frontend";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { type ObjectStore } from "@kamski-js/backend";
import { type SessionManager } from "@kamski-js/auth";
import { seedPosts, users, type PhotoPost, type User } from "./server/data.ts";
import { verifyCredentialPassword } from "./server/passwords.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { bindPhotoEnv, createPhotoStore } from "./server/storage.ts";

class Counters {
  public nextBatchSeq = 1;
  public nextPostSeq: number;
  public constructor(nextPostSeq: number) {
    this.nextPostSeq = nextPostSeq;
  }
}

class MutableList<T> extends Array<T> {
  public constructor(items: readonly T[] | number) {
    super();
    if (typeof items === "number") {
      this.length = items;
    } else {
      this.push(...items);
    }
  }
}

export interface AppCtx {
  rateLimitStore: RateLimitStore;
  sessions: SessionManager<SessionData>;
  users: User[];
  verifyPassword(user: User | undefined, password: string): Promise<boolean>;
  posts: PhotoPost[];
  photos: ObjectStore;
  counters: Counters;
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  bindPhotoEnv(env);
  return {
    rateLimitStore: createMemoryRateLimitStore({ maxEntries: 1000 }),
    counters: new Counters(seedPosts.length + 1),
    photos: createPhotoStore(),
    posts: new MutableList(seedPosts.map((post) => ({ ...post }))),
    sessions,
    users: users.map((user) => ({ ...user })),
    verifyPassword: (user, password) => verifyCredentialPassword(user, password, env),
  };
}

export default defineServer<AppCtx>({ createCtx });
