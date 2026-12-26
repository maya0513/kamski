import { type SessionStore } from "@kamski-js/stores";
import { createSqliteSessionStore } from "@kamski-js/stores/sqlite";
import { defineDeferredSessionManager } from "@kamski-js/auth";
import type { Role } from "./data.ts";
import { resolveDatabasePath } from "./database.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: resolveDatabasePath(process.env),
});

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "library_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
