import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/profile",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    await ctx.sessions.updateSession(session.id, { ...session.data, name: input.body.name });
    for (const entry of ctx.users) {
      if (entry.id === session.data.userId) {
        entry.name = input.body.name;
      }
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
