import { defineDeferredSessionManager, type SessionStore } from "@kamski-js/backend";
import { createSqliteSessionStore } from "@kamski-js/backend/sqlite";
import { join } from "node:path";
import type { Role } from "./data.server.ts";
import { sessionSecretSpec } from "./secrets.server.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const dbPath = join(process.cwd(), ".data", "sessions.db");

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "photodesk_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
