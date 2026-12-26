import { type SessionStore } from "@kamski-js/stores";
import { createSqliteSessionStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import { defineDeferredSessionManager } from "@kamski-js/auth";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  userId: string;
}

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: process.env.NODE_ENV === "test" ? ":memory:" : join(process.cwd(), ".data", "sessions.db"),
});

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "community_halls_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
