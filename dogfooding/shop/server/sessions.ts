import { defineDeferredSessionManager } from "@kamski-js/backend";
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

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: sessionSecretSpec,
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
