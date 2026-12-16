import { defineDeferredSessionManager } from "@kamski-js/auth";
import { type SessionStore } from "@kamski-js/stores";
import { createSqliteSessionStore, storeEncryption } from "@kamski-js/stores/sqlite";
import { join } from "node:path";
import type { Role, User } from "./data.ts";
import { sessionSecretSpec, storeEncryptionSecretSpec } from "./secrets.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
  version: number;
}

export function sessionDataFor(user: User): SessionData {
  return { name: user.name, role: user.role, userId: user.id, version: user.authVersion };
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
    return user === undefined ? null : sessionDataFor(user);
  },
};

const dbPath = join(process.cwd(), ".data", "sessions.db");

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  encryption: storeEncryption(storeEncryptionSecretSpec),
  path: dbPath,
});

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
  deferredSessions.bind(env);
}
