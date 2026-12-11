import {
  createKvSessionStore,
  createSessionManager,
  type KvNamespaceLike,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";

export interface SessionData {
  userId: string;
  name: string;
  role: Role;
}

let bound: SessionStore<SessionData> | undefined;

function requireBound(): SessionStore<SessionData> {
  if (bound === undefined) {
    throw new Error(
      "the SESSIONS kv binding is not bound: declare cloudflare.kvBindings in kamski.config.ts and let createCtx receive the worker env",
    );
  }
  return bound;
}

export const sessionStore: SessionStore<SessionData> = {
  delete: async (id: string): Promise<void> => requireBound().delete(id),
  get: async (id: string): Promise<SessionStoreEntry<SessionData> | undefined> =>
    requireBound().get(id),
  set: async (id: string, data: SessionData, options?: SessionStoreSetOptions): Promise<void> =>
    requireBound().set(id, data, options),
};

export function bindSessionEnv(env: unknown): void {
  if (bound !== undefined) {
    return;
  }
  const kv =
    typeof env === "object" && env !== null
      ? (env as { SESSIONS?: KvNamespaceLike }).SESSIONS
      : undefined;
  if (kv === undefined) {
    throw new Error(
      "the SESSIONS kv binding is missing from the worker env: declare cloudflare.kvBindings in kamski.config.ts",
    );
  }
  bound = createKvSessionStore<SessionData>(kv);
}

export const sessions = createSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: "corner-shop-demo-secret-awning-ledger-42",
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});
