import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { confirmPasswordReset } from "../server/password-reset.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      400: v.object({ error: v.literal("invalid_token") }),
    },
    input: {
      body: v.object({
        password: v.string({ maxLength: 128, minLength: 8 }),
        token: v.string({ maxLength: 128, minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/password-reset/confirm",
    rateLimits: [
      {
        count: "failures",
        key: "ip",
        limit: 10,
        onMissingIp: "reject",
        resetOnSuccess: true,
        store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
        windowSeconds: 900,
      },
    ],
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const reset = await confirmPasswordReset(ctx.db, input.body.token, input.body.password);
    if (!reset) {
      return json(400, { error: "invalid_token" });
    }
    return { ok: true as const };
  },
);
