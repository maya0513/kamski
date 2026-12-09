import { endpoint, json, v, withResponse } from "@kamski-js/backend";
import { roleSchema } from "../auth.ts";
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
    output: v.object({ name: v.string(), role: roleSchema }),
    path: "/api/login",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => entry.email === input.body.email);
    if (user === undefined || user.password !== input.body.password) {
      return json(401, { error: "invalid_credentials" });
    }
    const { csrfSetCookie, setCookie } = await ctx.sessions.createSession({
      name: user.name,
      role: user.role,
      userId: user.id,
    });
    return withResponse(
      { name: user.name, role: user.role },
      { setCookie: [setCookie, csrfSetCookie] },
    );
  },
);
