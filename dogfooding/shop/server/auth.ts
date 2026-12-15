import { defineRoleRequirement } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { sessions } from "./sessions.ts";

export const roleSchema = v.union([v.literal("admin"), v.literal("member")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

export const adminRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "admin",
  order: ["member", "admin"],
  roleOf: (session) => session.data.role,
});
