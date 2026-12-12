import { createMemorySessionStore, type SessionStore } from "@kamski-js/backend";
import { createDeferredSessions } from "./deferred-sessions.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  displayName: string;
}

export const sessionStore: SessionStore<SessionData> = createMemorySessionStore<SessionData>();

const deferredSessions = createDeferredSessions<SessionData>({
  cookieName: "live_board_session",
  secretSpec: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
