import { v } from "@kamski-js/backend";
import { sessions } from "./sessions.ts";

export const roleSchema = v.union([v.literal("editor"), v.literal("member")]);

export const sessionRequirement = sessions.sessionRequirement();

export const csrfRequirement = sessions.csrfRequirement(sessionRequirement);
