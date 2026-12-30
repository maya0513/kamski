import { defineDeferredSessionManager } from "@kamski-js/auth";
import { type SessionStore } from "@kamski-js/stores";
import { createSqliteSessionStore } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import { sessionSecretSpec } from "./secrets.ts";
import {
  sessionVersion,
  type SessionData,
  type SessionVersionCtx,
} from "./session-version.ts";

export type { SessionData } from "./session-version.ts";

const dbPath = join(process.cwd(), ".data", "corner-shop.db");

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  path: dbPath,
});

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
  deferredSessions.bind(env, options);
}
