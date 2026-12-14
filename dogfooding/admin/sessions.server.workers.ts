import {
  createD1SessionStore,
  defineDeferredSessionManager,
  d1Binding,
  defineDeferredSessionStore,
  type SessionStore,
} from "@kamski-js/backend";
import type { Role, User } from "./data.server.ts";
import { sessionSecretSpec } from "./secrets.server.ts";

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
  return createD1SessionStore<SessionData>(d1Binding(env, "DB"));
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
  deferredStore.bind(env);
  deferredSessions.bind(env);
}
