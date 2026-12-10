import { json, requirement, v } from "@kamski-js/backend";
import { sessions } from "./sessions.ts";

export const roleSchema = v.union([v.literal("admin"), v.literal("member")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

export const adminRequirement = requirement(
  "admin",
  [sessionRequirement],
  async (_request, _ctx, [session]) => {
    if (session.data.role !== "admin") {
      return { ok: false, response: json(403, { error: "forbidden" }) };
    }
    return { ok: true, value: session };
  },
);
