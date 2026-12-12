import { createMemorySessionStore, type SessionStore } from "@kamski-js/backend";
import type { Role } from "./data.ts";
import { createDeferredSessions } from "./deferred-sessions.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

export const sessionStore: SessionStore<SessionData> = createMemorySessionStore<SessionData>();

const deferredSessions = createDeferredSessions<SessionData>({
  cookieName: "library_session",
  secretSpec: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
