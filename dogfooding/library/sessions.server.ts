import {
  createMemorySessionStore,
  type SessionStore,
  defineDeferredSessionManager,
} from "@kamski-js/backend";
import type { Role } from "./data.server.ts";
import { sessionSecretSpec } from "./secrets.server.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

export const sessionStore: SessionStore<SessionData> = createMemorySessionStore<SessionData>();

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "library_session",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  deferredSessions.bind(env);
}
