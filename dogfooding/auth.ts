import { json, requirement, type Session } from "@kamski-js/backend";
import type { AppCtx } from "./kamski.server.ts";
import type { SessionData } from "./sessions.ts";

export const adminRequirement = requirement<Session<SessionData>, AppCtx>(
  "admin",
  async (request, ctx) => {
    const session = await ctx.sessions.readSession(request);
    if (session === null) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    if (session.data.role !== "admin") {
      return { ok: false, response: json(403, { error: "forbidden" }) };
    }
    return { ok: true, value: session };
  },
);
