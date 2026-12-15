import { createMemoryAuthStateStore } from "@kamski-js/stores";
import { defineOAuthEndpoints, definePasskeyEndpoints, type PasskeyChallenge, type PasskeyCredential } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { csrfRequirement, roleSchema, sessionRequirement } from "./auth.ts";
import type { User } from "./data.ts";
import { sessions, type SessionData } from "./sessions.ts";

export interface StoredPasskey {
  credential: PasskeyCredential;
  userId: string;
}

export const oauthEndpoints = defineOAuthEndpoints<AppCtx, User, SessionData>({
  exchange: async ({ code, ctx }) => {
    if (code !== "demo-admin") {
      return null;
    }
    return ctx.users.find((user) => user.role === "admin") ?? null;
  },
  failurePath: "/login",
  provider: {
    authorizationUrl: "https://provider.example/authorize",
    clientId: "admin-console",
    scopes: ["openid", "profile"],
  },
  redirectUri: "https://admin-console.example/api/auth/oauth/callback",
  session: (user) => ({
    name: user.name,
    role: user.role,
    userId: user.id,
    version: user.authVersion,
  }),
  sessions,
  stateStore: createMemoryAuthStateStore(),
});

export const passkeyEndpoints = definePasskeyEndpoints<
  AppCtx,
  User,
  SessionData,
  { name: string; role: User["role"] },
  { data: SessionData }
>({
  challengeStore: createMemoryAuthStateStore<PasskeyChallenge>(),
  csrfRequirement,
  credentialById: async (id, ctx) => {
    const stored = ctx.passkeys.get(id);
    if (stored === undefined) {
      return null;
    }
    const principal = ctx.users.find((user) => user.id === stored.userId);
    return principal === undefined ? null : { credential: stored.credential, principal };
  },
  credentialsOf: async (userId, ctx) =>
    [...ctx.passkeys.values()]
      .filter((stored) => stored.userId === userId)
      .map((stored) => stored.credential),
  onSignCount: (id, signCount, ctx) => {
    const stored = ctx.passkeys.get(id);
    if (stored !== undefined) {
      stored.credential.signCount = signCount;
    }
  },
  output: v.object({ name: v.string(), role: roleSchema }),
  policy: {
    origins: ["https://admin-console.example", "http://localhost"],
    rpId: "admin-console.example",
    rpName: "Admin Console",
  },
  present: (user) => ({ name: user.name, role: user.role }),
  register: async (auth, credential, ctx) => {
    ctx.passkeys.set(credential.id, { credential, userId: auth.data.userId });
  },
  requirement: sessionRequirement,
  session: (user) => ({
    name: user.name,
    role: user.role,
    userId: user.id,
    version: user.authVersion,
  }),
  sessions,
  user: (auth, ctx) => {
    const user = ctx.users.find((entry) => entry.id === auth.data.userId);
    return {
      displayName: user?.name ?? auth.data.name,
      id: auth.data.userId,
      name: user?.email ?? auth.data.name,
    };
  },
});
