import { defineRoleRequirement } from "@kamski-js/auth";
import { v } from "@kamski-js/validation";
import type { User } from "./data.ts";
import { sessions } from "./sessions.ts";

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

export const userOutput = v.object({ name: v.string(), role: roleSchema });

export function presentUser(user: User): { name: string; role: User["role"] } {
  return { name: user.name, role: user.role };
}
