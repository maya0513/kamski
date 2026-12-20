import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { normalizeEmail, requestPasswordReset } from "../server/password-reset.ts";

export default defineEndpoint(
  {
    auth: "public",
    input: {
      body: v.object({ email: v.string({ maxLength: 254, minLength: 3 }) }),
    },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/password-reset/request",
    rateLimits: [
      {
        count: "requests",
        key: (input) => normalizeEmail(input.body.email),
        limit: 3,
        store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
        windowSeconds: 900,
      },
      {
        count: "requests",
        key: "ip",
        limit: 10,
        onMissingIp: "reject",
        store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
        windowSeconds: 900,
      },
    ],
  },
  async (input, ctx: Readonly<AppCtx>) => {
    await requestPasswordReset(
      {
        db: ctx.db,
        enqueueMailDrain: async () => {
          await ctx.jobQueue.enqueue("deliverMail", null);
        },
        site: ctx.site,
        users: ctx.users,
      },
      input.body.email,
    );
    return { ok: true as const };
  },
);
