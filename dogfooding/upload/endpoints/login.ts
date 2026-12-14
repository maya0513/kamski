import { defineLoginEndpoint, v } from "@kamski-js/backend";
import { roleSchema } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { sessions } from "../server/sessions.ts";

export default defineLoginEndpoint({
  authenticate: async ({ email, password }, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => entry.email === email);
    const verified = await ctx.verifyPassword(user, password);
    return user !== undefined && verified ? user : null;
  },
  output: v.object({ name: v.string(), role: roleSchema }),
  present: (user) => ({ name: user.name, role: user.role }),
  rateLimit: {
    check: (email, ctx: Readonly<AppCtx>) => ctx.loginRateLimiter.check(email, Date.now()),
    recordFailure: (email, ctx: Readonly<AppCtx>) =>
      ctx.loginRateLimiter.recordFailure(email, Date.now()),
    recordSuccess: (email, ctx: Readonly<AppCtx>) => ctx.loginRateLimiter.recordSuccess(email),
  },
  session: (user) => ({ name: user.name, role: user.role, userId: user.id }),
  sessions,
});
