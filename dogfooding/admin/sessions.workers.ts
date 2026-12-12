import {
  createD1SessionStore,
  type D1DatabaseLike,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";
import { createDeferredSessions } from "./deferred-sessions.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

let boundStore: SessionStore<SessionData> | null = null;

function requireBoundStore(): SessionStore<SessionData> {
  if (boundStore === null) {
    throw new Error(
      "the DB d1 binding is not bound: declare cloudflare.d1Bindings in kamski.config.ts and let createCtx receive the worker env",
    );
  }
  return boundStore;
}

export const sessionStore: SessionStore<SessionData> = {
  delete: async (id: string): Promise<void> => requireBoundStore().delete(id),
  get: async (id: string): Promise<SessionStoreEntry<SessionData> | undefined> =>
    requireBoundStore().get(id),
  set: async (id: string, data: SessionData, options?: SessionStoreSetOptions): Promise<void> =>
    requireBoundStore().set(id, data, options),
  get updateIfPresent():
    | ((id: string, data: SessionData, options?: SessionStoreSetOptions) => Promise<boolean>)
    | undefined {
    const update = boundStore?.updateIfPresent;
    return update === undefined
      ? undefined
      : async (id: string, data: SessionData, options?: SessionStoreSetOptions): Promise<boolean> =>
          update(id, data, options);
  },
};

const deferredSessions = createDeferredSessions<SessionData>({
  cookieName: "admin_console_session",
  hostPrefix: true,
  sameSite: "Strict",
  secretSpec: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  if (boundStore === null) {
    const db =
      typeof env === "object" && env !== null ? (env as { DB?: D1DatabaseLike }).DB : undefined;
    if (db === undefined) {
      throw new Error(
        "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
      );
    }
    boundStore = createD1SessionStore<SessionData>(db);
  }
  deferredSessions.bind(env);
}
