import { createSqliteSessionStore } from "@kamski-js/stores/sqlite";
import { defineDeferredSessionManager, defineDeferredSessionStore } from "@kamski-js/auth";
import { bindDeferred } from "@kamski-js/backend";
import { type SessionStore } from "@kamski-js/stores";
import type { Role } from "./data.ts";
import { resolveDatabasePath } from "./database.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferredStore = defineDeferredSessionStore<SessionData>(
  (env) =>
    createSqliteSessionStore<SessionData>({
      path: resolveDatabasePath(env as Record<string, string | undefined>),
    }),
  { scope: "host" },
);

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "library_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown, options?: { production?: boolean }): void {
  bindDeferred(env, [deferredStore, deferredSessions], options);
}
