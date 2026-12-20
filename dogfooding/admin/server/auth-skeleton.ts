import { createMemoryAuthStateStore } from "@kamski-js/stores";
import {
  defineOAuthEndpoints,
  definePasskeyEndpoints,
  type PasskeyChallenge,
  type PasskeyCredential,
} from "@kamski-js/auth";
import type { AppCtx } from "../kamski.server.ts";
import { recordAudit } from "./audit.ts";
import {
  exchangeOAuthCode,
  oauthProviderFor,
  oauthRedirectUri,
  passkeyPolicyFor,
} from "./auth-config.ts";
import { csrfRequirement, presentUser, sessionRequirement, userOutput } from "./auth.ts";
import type { User } from "./data.ts";
import { sessionDataFor, sessions, type SessionData } from "./sessions.ts";

export interface StoredPasskey {
  credential: PasskeyCredential;
  userId: string;
}

function credentialsOfUser(ctx: Readonly<AppCtx>, userId: string): PasskeyCredential[] {
  return [...ctx.passkeys.values()]
    .filter((stored) => stored.userId === userId)
    .map((stored) => stored.credential);
}

export const oauthEndpoints = defineOAuthEndpoints<AppCtx, User, SessionData>({
  exchange: async ({ code, codeVerifier, ctx, redirectUri }) => {
    const { detail, user } = await exchangeOAuthCode(
      ctx.env,
      ctx.users,
      { code, codeVerifier, redirectUri },
      { mockState: ctx.mockOAuth, site: ctx.site },
    );
    if (user === null) {
      recordAudit(ctx, { id: "anonymous", role: "anonymous" }, "oauth.failure", "oauth", detail);
      return null;
    }
    recordAudit(ctx, { id: user.id, role: user.role }, "oauth.success", user.id, detail);
    return user;
  },
  failurePath: "/login",
  onFailure: (reason, ctx) => {
    recordAudit(ctx, { id: "anonymous", role: "anonymous" }, "oauth.failure", "oauth", reason);
  },
  provider: (ctx) => oauthProviderFor(ctx.env, ctx.site),
  rateLimits: [
    {
      count: "requests",
      key: "ip",
      limit: 10,
      onMissingIp: "reject",
      store: (ctx) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  redirectUri: (ctx) => oauthRedirectUri(ctx.site),
  session: sessionDataFor,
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
  credentialById: async (id, ctx) => {
    const stored = ctx.passkeys.get(id);
    if (stored === undefined) {
      return null;
    }
    const principal = ctx.users.find((user) => user.id === stored.userId);
    return principal === undefined ? null : { credential: stored.credential, principal };
  },
  credentialsOf: async (userId, ctx) => credentialsOfUser(ctx, userId),
  csrfRequirement,
  excludeCredentialsOf: async (auth, ctx) => credentialsOfUser(ctx, auth.data.userId),
  onSignCount: (id, signCount, ctx) => {
    const stored = ctx.passkeys.get(id) as StoredPasskey;
    stored.credential.signCount = signCount;
  },
  output: userOutput,
  policy: (ctx) => passkeyPolicyFor(ctx.env, ctx.site),
  present: presentUser,
  rateLimits: [
    {
      count: "failures",
      key: (input) => input.body.id,
      limit: 5,
      resetOnSuccess: true,
      store: (ctx) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
    {
      count: "failures",
      key: "ip",
      limit: 20,
      onMissingIp: "reject",
      resetOnSuccess: true,
      store: (ctx) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  register: async (auth, credential, ctx) => {
    ctx.passkeys.set(credential.id, { credential, userId: auth.data.userId });
  },
  requirement: sessionRequirement,
  session: sessionDataFor,
  sessions,
  user: (auth, ctx) => {
    const user = ctx.users.find((entry) => entry.id === auth.data.userId) as User;
    return { displayName: user.name, id: auth.data.userId, name: user.email };
  },
});
