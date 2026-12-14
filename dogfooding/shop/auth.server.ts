import { defineRoleRequirement, v } from "@kamski-js/backend";
import { sessions } from "./sessions.server.ts";

export const roleSchema = v.union([v.literal("admin"), v.literal("member")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

export const adminRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "admin",
  order: ["member", "admin"],
  roleOf: (session) => session.data.role,
});
