import {
  createD1SessionStore,
  defineDeferredSessionManager,
  defineDeferredSessionStore,
  type D1DatabaseLike,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role, User } from "./data.ts";
import { sessionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
  version: number;
}

let boundUsers: User[] = [];

export function bindSessionUsers(users: User[]): void {
  boundUsers = users;
}

function userFor(data: SessionData): User | undefined {
  return boundUsers.find((user) => user.id === data.userId);
}

export const sessionVersion = {
  current: async (data: SessionData): Promise<number> =>
    userFor(data)?.authVersion ?? Number.POSITIVE_INFINITY,
  of: (data: SessionData): number => data.version,
  refresh: async (data: SessionData): Promise<SessionData | null> => {
    const user = userFor(data);
    return user === undefined
      ? null
      : { name: user.name, role: user.role, userId: user.id, version: user.authVersion };
  },
};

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
  cookieName: "admin_console_session",
  hostPrefix: true,
  sameSite: "Strict",
  secret: sessionSecretSpec,
  slidingExpiration: undefined,
  store: sessionStore,
  ttlSeconds: 3600,
  version: sessionVersion,
});

export const sessions = deferredSessions.sessions;

export function bindSessionEnv(env: unknown): void {
  if (boundStore === null) {
    const db =
      typeof env === "object" && env !== null ? (env as { DB?: D1DatabaseLike }).DB : undefined;
    if (db === undefined) {
      throw new Error(
        "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
      );
    }
    boundStore = createD1SessionStore<SessionData>(db);
  }
  deferredSessions.bind(env);
}
