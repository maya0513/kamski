import { defineRoleRequirement, v } from "@kamski-js/backend";
import { sessions } from "./sessions.server.ts";

export const roleSchema = v.union([v.literal("librarian"), v.literal("member")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);

export const memberRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "member",
  order: ["member", "librarian"],
  roleOf: (session) => session.data.role,
});

export const librarianRequirement = defineRoleRequirement(sessionRequirement, {
  minimum: "librarian",
  order: ["member", "librarian"],
  roleOf: (session) => session.data.role,
});
