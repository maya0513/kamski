import {
  createD1SessionStore,
  createDeferredSessionStore,
  createSessionManager,
  type D1DatabaseLike,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferred = createDeferredSessionStore<SessionData, D1DatabaseLike>({
  binding: "DB",
  create: (db) => createD1SessionStore<SessionData>(db),
  kind: "d1",
});

export const sessionStore: SessionStore<SessionData> = deferred.store;

export function bindSessionEnv(env: unknown): void {
  deferred.bind(env);
}

export const sessions = createSessionManager<SessionData>({
  cookieName: "admin_console_session",
  secret: "admin-console-demo-session-secret-7f3a9c",
  store: sessionStore,
  ttlSeconds: 3600,
});
