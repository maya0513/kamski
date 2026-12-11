import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";

export interface SessionData {
  displayName: string;
}

export const sessions = createSessionManager<SessionData>({
  cookieName: "live_board_session",
  secret: "live-board-dogfooding-secret-0123",
  store: createMemorySessionStore<SessionData>(),
  ttlSeconds: 3600,
});
