import { json, defineRequirement, v } from "@kamski-js/backend";
import type { Role } from "./data.server.ts";
import { sessions } from "./sessions.server.ts";

export const roleSchema = v.union([v.literal("admin"), v.literal("member"), v.literal("viewer")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

const roleRank: Record<Role, number> = { admin: 3, member: 2, viewer: 1 };

export function roleRequirement(minimum: Role) {
  return defineRequirement(
    `role:${minimum}`,
    async (_request, _ctx, [session]) => {
      if (roleRank[session.data.role] < roleRank[minimum]) {
        return { ok: false, response: json(403, { error: "forbidden" }) };
      }
      return { ok: true, value: session };
    },
    {
      deps: [sessionRequirement],
      openapi: {
        description: `Requires the ${minimum} role or above.`,
        responses: { 403: v.object({ error: v.literal("forbidden") }) },
      },
    },
  );
}

export const memberRequirement = roleRequirement("member");

export const adminRequirement = roleRequirement("admin");
