import {
  createD1SessionStore,
  defineDeferredSessionManager,
  defineDeferredSessionStore,
  type D1DatabaseLike,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role } from "./data.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
}

const deferredStore = defineDeferredSessionStore<SessionData>((env) => {
  const db =
    typeof env === "object" && env !== null ? (env as { DB?: D1DatabaseLike }).DB : undefined;
  if (db === undefined) {
    throw new Error(
      "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
    );
  }
  return createD1SessionStore<SessionData>(db);
});

export const sessionStore: SessionStore<SessionData> = deferredStore.store;

const deferredSessions = defineDeferredSessionManager<SessionData>({
  cookieName: "corner_shop_session",
  secret: sessionSecretSpec,
  slidingExpiration: { maxLifetimeSeconds: 86_400 },
  store: sessionStore,
  ttlSeconds: 3600,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  if (boundStore === null) {
    const db =
      typeof env === "object" && env !== null
        ? (env as { DB?: D1DatabaseLike }).DB
        : undefined;
    if (db === undefined) {
      throw new Error(
        "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
      );
    }
    boundStore = createD1SessionStore<SessionData>(db);
  }
  deferredSessions.bind(env);
}
