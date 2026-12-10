import { createSessionManager, type SessionStore } from "@kamski-js/backend";
import { createSqliteSessionStore } from "@kamski-js/backend/sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Role } from "./data.ts";

export interface SessionData {
  userId: string;
  name: string;
  role: Role;
}

const dbPath = join(process.cwd(), ".data", "sessions.db");
mkdirSync(dirname(dbPath), { recursive: true });

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

export const sessions = createSessionManager<SessionData>({
  cookieName: "photodesk_session",
  secret: "photodesk-demo-secret-lantern-42",
  store: sessionStore,
  ttlSeconds: 3600,
});

export function bindSessionEnv(_env: unknown): void {}
