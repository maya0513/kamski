import { createD1SessionStore } from "@kamski-js/stores/d1";
import { defineDeferredSessionManager, defineDeferredSessionStore } from "@kamski-js/auth";
import { bindDeferred, d1Binding } from "@kamski-js/backend";
import { type SessionStore } from "@kamski-js/stores";
import type { Role } from "./data.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferredStore = defineDeferredSessionStore<SessionData>(
  (env) => {
    return createD1SessionStore<SessionData>(d1Binding(env, "DB"));
  },
  { scope: "shared" },
);

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "photodesk_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown, options?: { production?: boolean }): void {
  bindDeferred(env, [deferredStore, deferredSessions], options);
}
