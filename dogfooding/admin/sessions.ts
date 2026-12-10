import { createSessionManager, type SessionStore } from "@kamski-js/backend";
import { createSqliteSessionStore } from "@kamski-js/backend/sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Role } from "./data.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const dbPath = join(process.cwd(), ".data", "sessions.db");
mkdirSync(dirname(dbPath), { recursive: true });

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

export const sessions = createSessionManager<SessionData>({
  cookieName: "admin_console_session",
  secret: "admin-console-demo-session-secret-7f3a9c",
  store: sessionStore,
  ttlSeconds: 3600,
});

export function bindSessionEnv(_env: unknown): void {}
