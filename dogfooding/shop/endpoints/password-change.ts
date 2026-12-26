import { definePasswordChangeEndpoint } from "@kamski-js/auth";
import type { AppCtx } from "../kamski.server.ts";
import { passwordPolicy } from "../server/account-policy.ts";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { passwordHasher } from "../server/passwords.ts";
import type { SessionData } from "../server/session-version.ts";

export default definePasswordChangeEndpoint<AppCtx, SessionData>({
  csrfRequirement,
  hashPassword: (password) => passwordHasher.hash(password),
  onChanged: async (changed, session, ctx) => {
    await ctx.sessions.updateSession(session.id, { ...session.data, version: changed.epoch });
  },
  passwordPolicy,
  rateLimits: [
    {
      key: "session",
      limit: 5,
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
    {
      key: "ip",
      limit: 10,
      onMissingIp: "reject",
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  sessionRequirement,
  store: (ctx) => ctx.passwordChange,
  userId: (session) => session.data.userId,
  verifyCurrentPassword: async (userId, password, ctx) => {
    const user = ctx.users.find((entry) => entry.id === userId);
    if (user === undefined) {
      return null;
    }
    const credential = await ctx.db.credentialFor(userId);
    if (credential !== undefined) {
      const verified = await passwordHasher.verify(password, credential.passwordHash);
      return verified ? { expectedPasswordHash: credential.passwordHash } : null;
    }
    const verified = await ctx.verifyPassword(user, password);
    return verified ? { expectedPasswordHash: null } : null;
  },
});
