import {
  createD1SessionStore,
  createDeferredSessionStore,
  type D1DatabaseLike,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";
import { createDeferredSessions } from "./deferred-sessions.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferredStore = createDeferredSessionStore<SessionData, D1DatabaseLike>({
  binding: "DB",
  create: (db) => createD1SessionStore<SessionData>(db),
  kind: "d1",
});

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = createDeferredSessions<SessionData>({
  cookieName: "corner_shop_session",
  secretSpec: sessionSecretSpec,
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredStore.bind(env);
  deferredSessions.bind(env);
}
