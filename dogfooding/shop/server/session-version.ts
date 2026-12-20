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

export type AuthVersionLookup = (userId: string) => Promise<number>;

let boundLookup: AuthVersionLookup | null = null;

export function bindAuthVersionLookup(lookup: AuthVersionLookup): void {
  boundLookup = lookup;
}

export const sessionVersion = {
  current: async (data: SessionData): Promise<number> =>
    boundLookup === null ? Number.POSITIVE_INFINITY : boundLookup(data.userId),
  of: (data: SessionData): number => data.version,
  refresh: async (): Promise<SessionData | null> => null,
};
