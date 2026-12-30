import { defineDeferredSessionManager } from "@kamski-js/auth";
import { type SessionStore } from "@kamski-js/stores";
import { createSqliteSessionStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import type { Role } from "./data.ts";
import { sessionSecretSpec } from "./secrets.ts";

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

export function bindSessionEnv(env: unknown, options?: { production?: boolean }): void {
  deferredSessions.bind(env, options);
}
