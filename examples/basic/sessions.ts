import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";

export interface SessionData {
  name: string;
}

export const sessions = createSessionManager<SessionData>({
  secret: "example-secret-do-not-use-in-production",
  store: createMemorySessionStore<SessionData>(),
  ttlSeconds: 3600,
});
