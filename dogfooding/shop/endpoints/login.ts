import { defineLoginEndpoint } from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
import { roleSchema } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { normalizeEmail } from "../server/account-policy.ts";
import { INITIAL_AUTH_VERSION, sessionDataFor } from "../server/session-version.ts";
import { sessions } from "../server/sessions.ts";

export default defineLoginEndpoint({
  authenticate: async ({ email, password }, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => normalizeEmail(entry.email) === normalizeEmail(email));
    const verified = await ctx.verifyPassword(user, password);
    if (user === undefined || !verified) {
      return null;
    }
    const credential = await ctx.db.credentialFor(user.id);
    return { ...user, authVersion: credential?.authVersion ?? INITIAL_AUTH_VERSION };
  },
  output: v.object({ name: v.string(), role: roleSchema }),
  present: (user) => ({ name: user.name, role: user.role }),
  rateLimits: [
    {
      limit: 5,
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
    {
      key: "ip",
      limit: 20,
      onMissingIp: "reject",
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  session: (user) => sessionDataFor(user, user.authVersion),
  sessions,
});
