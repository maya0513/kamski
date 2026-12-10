import {
  createD1SessionStore,
  createSessionManager,
  type D1DatabaseLike,
  type SessionStore,
  type SessionStoreEntry,
  type SessionStoreSetOptions,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

let bound: SessionStore<SessionData> | undefined;

function requireBound(): SessionStore<SessionData> {
  if (bound === undefined) {
    throw new Error(
      "the DB d1 binding is not bound: declare cloudflare.d1Bindings in kamski.config.ts and let createCtx receive the worker env",
    );
  }
  return bound;
}

export const sessionStore: SessionStore<SessionData> = {
  delete: async (id: string): Promise<void> => requireBound().delete(id),
  get: async (id: string): Promise<SessionStoreEntry<SessionData> | undefined> =>
    requireBound().get(id),
  set: async (id: string, data: SessionData, options?: SessionStoreSetOptions): Promise<void> =>
    requireBound().set(id, data, options),
};

export function bindSessionEnv(env: unknown): void {
  if (bound !== undefined) {
    return;
  }
  const db =
    typeof env === "object" && env !== null ? (env as { DB?: D1DatabaseLike }).DB : undefined;
  if (db === undefined) {
    throw new Error(
      "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
    );
  }
  bound = createD1SessionStore<SessionData>(db);
}

export const sessions = createSessionManager<SessionData>({
  cookieName: "admin_console_session",
  secret: "admin-console-demo-session-secret-7f3a9c",
  store: sessionStore,
  ttlSeconds: 3600,
});
