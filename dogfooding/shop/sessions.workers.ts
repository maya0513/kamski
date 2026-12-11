import {
  createKvSessionStore,
  createDeferredSessionStore,
  createSessionManager,
  type KvNamespaceLike,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";

export interface SessionData {
  userId: string;
  name: string;
  role: Role;
}

const deferred = createDeferredSessionStore<SessionData, KvNamespaceLike>({
  binding: "SESSIONS",
  create: (kv) => createKvSessionStore<SessionData>(kv),
  kind: "kv",
});

export const sessionStore: SessionStore<SessionData> = deferred.store;

export function bindSessionEnv(env: unknown): void {
  deferred.bind(env);
}

export const sessions = createSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: "corner-shop-demo-secret-awning-ledger-42",
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});
