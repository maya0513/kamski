import {
  createD1SessionStore,
  defineDeferredSessionManager,
  d1Binding,
  defineDeferredSessionStore,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role } from "./data.server.ts";
import { sessionSecretSpec } from "./secrets.server.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferredStore = defineDeferredSessionStore<SessionData>((env) => {
  return createD1SessionStore<SessionData>(d1Binding(env, "DB"));
});

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: sessionSecretSpec,
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredStore.bind(env);
  deferredSessions.bind(env);
}
