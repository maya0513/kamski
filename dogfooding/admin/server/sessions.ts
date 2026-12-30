import {
  defineDeferredSessionManager,
  type SessionVersionOptions,
} from "@kamski-js/auth";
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

export interface SessionVersionCtx {
  users: readonly User[];
}

function userFor(data: SessionData, ctx: SessionVersionCtx): User | undefined {
  return ctx.users.find((user) => user.id === data.userId);
}

export const sessionVersion: SessionVersionOptions<SessionData, SessionVersionCtx> = {
  current: async (data, ctx) => userFor(data, ctx)?.authVersion ?? Number.POSITIVE_INFINITY,
  of: (data) => data.version,
  refresh: async (data, ctx) => {
    const user = userFor(data, ctx);
    return user === undefined ? null : sessionDataFor(user);
  },
};

const dbPath = join(process.cwd(), ".data", "sessions.db");

export const sessionStore: SessionStore<SessionData> = createSqliteSessionStore<SessionData>({
  encryption: storeEncryption(storeEncryptionSecretSpec),
  path: dbPath,
});

const deferredSessions = defineDeferredSessionManager<SessionData, SessionVersionCtx>({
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

export function bindSessionEnv(env: unknown, options?: { production?: boolean }): void {
  deferredSessions.bind(env, options);
}
