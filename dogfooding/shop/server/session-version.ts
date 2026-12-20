import type { SessionVersionOptions } from "@kamski-js/auth";
import type { Role, User } from "./data.ts";

export interface SessionData {
  name: string;
  role: Role;
  userId: string;
  version: number;
}

export const INITIAL_AUTH_VERSION = 1;

export function sessionDataFor(user: User, authVersion: number): SessionData {
  return { name: user.name, role: user.role, userId: user.id, version: authVersion };
}

export interface SessionVersionCtx {
  db: {
    credentialFor(userId: string): Promise<{ authVersion: number } | undefined>;
  };
  users: readonly { id: string }[];
}

export const sessionVersion: SessionVersionOptions<SessionData, SessionVersionCtx> = {
  current: async (data, ctx) => {
    if (!ctx.users.some((user) => user.id === data.userId)) {
      return Number.POSITIVE_INFINITY;
    }
    const credential = await ctx.db.credentialFor(data.userId);
    return credential?.authVersion ?? INITIAL_AUTH_VERSION;
  },
  of: (data) => data.version,
};
