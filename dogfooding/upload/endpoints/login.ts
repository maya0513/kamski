import { defineLoginEndpoint } from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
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
  session: (user) => ({ name: user.name, role: user.role, userId: user.id }),
  sessions,
});
