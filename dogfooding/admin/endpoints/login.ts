import { defineEndpoint, json, v, withResponse } from "@kamski-js/backend";
import { recordAudit } from "../audit.server.ts";
import { roleSchema } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      401: v.object({ error: v.literal("invalid_credentials") }),
      429: {
        description: "Too many sign-in attempts.",
        headers: {
          "retry-after": { description: "Seconds to wait before retrying.", required: true },
        },
        schema: v.object({ error: v.literal("rate_limited") }),
      },
    },
    input: {
      body: v.object({
        email: v.string({ minLength: 3 }),
        password: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ name: v.string(), role: roleSchema }),
    path: "/api/login",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const retryAfterSeconds = ctx.loginRateLimiter.check(input.body.email, Date.now());
    if (retryAfterSeconds > 0) {
      return new Response(JSON.stringify({ error: "rate_limited" }), {
        headers: {
          "content-type": "application/json",
          "retry-after": String(retryAfterSeconds),
        },
        status: 429,
      });
    }
    const user = ctx.users.find((entry) => entry.email === input.body.email);
    const verified = await ctx.verifyPassword(user, input.body.password);
    if (user === undefined || !verified) {
      ctx.loginRateLimiter.recordFailure(input.body.email, Date.now());
      recordAudit(
        ctx,
        { id: "anonymous", role: "anonymous" },
        "login.failure",
        input.body.email,
        "invalid credentials",
      );
      return json(401, { error: "invalid_credentials" });
    }
    ctx.loginRateLimiter.recordSuccess(input.body.email);
    recordAudit(ctx, { id: user.id, role: user.role }, "login.success", user.id, user.email);
    const { csrfSetCookie, setCookie } = await ctx.sessions.createSession({
      name: user.name,
      role: user.role,
      userId: user.id,
      version: user.authVersion,
    });
    return withResponse(
      { name: user.name, role: user.role },
      { setCookie: [setCookie, csrfSetCookie] },
    );
  },
);
