import { endpoint, json, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: "public",
    input: {
      body: v.object({
        email: v.string({ minLength: 3 }),
        password: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ csrf: v.string(), name: v.string(), role: v.string() }),
    path: "/api/login",
  },
  async (input, ctx: AppCtx) => {
    const user = ctx.users.find((entry) => entry.email === input.body.email);
    if (user === undefined || user.password !== input.body.password) {
      return json(401, { error: "invalid_credentials" });
    }
    const { session, setCookie } = await ctx.sessions.createSession({
      name: user.name,
      role: user.role,
      userId: user.id,
    });
    const csrf = await ctx.sessions.issueCsrfToken(session.id);
    return new Response(JSON.stringify({ csrf, name: user.name, role: user.role }), {
      headers: { "content-type": "application/json", "set-cookie": setCookie },
      status: 200,
    });
  },
);
