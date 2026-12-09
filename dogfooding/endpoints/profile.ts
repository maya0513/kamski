import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { csrfRequirement, sessionRequirement } from "../auth.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/profile",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    await ctx.sessions.updateSession(session.id, { ...session.data, name: input.body.name });
    const user = ctx.users.find((entry) => entry.id === session.data.userId);
    if (user !== undefined) {
      user.name = input.body.name;
    }
    return { name: input.body.name };
  },
);
