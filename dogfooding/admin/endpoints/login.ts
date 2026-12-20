import { defineLoginEndpoint } from "@kamski-js/auth";
import { recordAudit } from "../server/audit.ts";
import { presentUser, userOutput } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { sessionDataFor, sessions } from "../server/sessions.ts";

export default defineLoginEndpoint({
  authenticate: async ({ email, password }, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => entry.email === email);
    const verified = await ctx.verifyPassword(user, password);
    return user !== undefined && verified ? user : null;
  },
  onFailure: (email, ctx: Readonly<AppCtx>) => {
    recordAudit(
      ctx,
      { id: "anonymous", role: "anonymous" },
      "login.failure",
      email,
      "invalid credentials",
    );
  },
  onSuccess: (email, user, ctx: Readonly<AppCtx>) => {
    recordAudit(ctx, { id: user.id, role: user.role }, "login.success", user.id, email);
  },
  output: userOutput,
  present: presentUser,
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
  session: sessionDataFor,
  sessions,
});
