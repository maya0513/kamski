import { endpoint, v } from "@kamski-js/backend";
import { recordAudit } from "../audit.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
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
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "profile.update",
      session.data.userId,
      input.body.name,
    );
    return { name: input.body.name };
  },
);
