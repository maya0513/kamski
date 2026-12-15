import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { defineDeferredSessionManager } from "@kamski-js/backend";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  userId: string;
}

export const sessionStore: SessionStore<SessionData> = createMemorySessionStore<SessionData>();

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
