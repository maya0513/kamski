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

const dbPath = join(process.cwd(), ".data", "corner-shop.db");
mkdirSync(dirname(dbPath), { recursive: true });

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

export const sessions = createSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: "corner-shop-demo-secret-awning-ledger-42",
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});

export function bindSessionEnv(_env: unknown): void {}
