import { defineEndpoint, json, v, withResponse } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { verifyUserPassword } from "../passwords.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: { 401: v.object({ error: v.literal("invalid_credentials") }) },
    input: {
      body: v.object({
        email: v.string({ minLength: 3 }),
        password: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/login",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const user = ctx.users.find((entry) => entry.email === input.body.email);
    const verified = await verifyUserPassword(user?.passwordHash, input.body.password);
    if (user === undefined || !verified) {
      return json(401, { error: "invalid_credentials" });
    }
    const { csrfSetCookie, setCookie } = await ctx.sessions.createSession({
      name: user.name,
      userId: user.id,
    });
    return withResponse({ name: user.name }, { setCookie: [setCookie, csrfSetCookie] });
  },
);
