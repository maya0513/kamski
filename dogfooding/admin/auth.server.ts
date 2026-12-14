import { defineRoleRequirement, v } from "@kamski-js/backend";
import { sessions } from "./sessions.server.ts";

export const roleSchema = v.union([v.literal("admin"), v.literal("member"), v.literal("viewer")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

export const memberRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "member",
  order: ["viewer", "member", "admin"],
  roleOf: (session) => session.data.role,
});

export const adminRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "admin",
  order: ["viewer", "member", "admin"],
  roleOf: (session) => session.data.role,
});
