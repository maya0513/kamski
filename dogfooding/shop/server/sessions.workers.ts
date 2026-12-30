import { createD1SessionStore } from "@kamski-js/stores/d1";
import { defineDeferredSessionManager, defineDeferredSessionStore } from "@kamski-js/auth";
import { bindDeferred, d1Binding } from "@kamski-js/backend";
import { type SessionStore } from "@kamski-js/stores";
import { sessionSecretSpec } from "./secrets.ts";
import { sessionVersion, type SessionData, type SessionVersionCtx } from "./session-version.ts";

export type { SessionData } from "./session-version.ts";

const deferredStore = defineDeferredSessionStore<SessionData>(
  (env) => {
    return createD1SessionStore<SessionData>(d1Binding(env, "DB"));
  },
  { scope: "shared" },
);

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = defineDeferredSessionManager<SessionData, SessionVersionCtx>({
  cookieName: "corner_shop_session",
  secret: sessionSecretSpec,
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
  version: sessionVersion,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown, options?: { production?: boolean }): void {
  bindDeferred(env, [deferredStore, deferredSessions], options);
}
