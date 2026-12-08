import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";
import type { Role } from "./data.ts";

export interface SessionData {
  userId: string;
  name: string;
  role: Role;
}

export const sessionStore = createMemorySessionStore<SessionData>();

export const sessions = createSessionManager<SessionData>({
  cookieName: "saurus_session",
  secret: "saurus-dogfooding-secret",
  store: sessionStore,
  ttlSeconds: 3600,
});
