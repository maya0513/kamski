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
  cookieName: "photodesk_session",
  secret: "photodesk-demo-secret-lantern-420",
  store: sessionStore,
  ttlSeconds: 3600,
});
