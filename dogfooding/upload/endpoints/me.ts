import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { roleSchema, sessionRequirement } from "../server/auth.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    method: "GET",
    output: v.object({ id: v.string(), name: v.string(), role: roleSchema }),
    path: "/api/me",
  },
  (_input, _ctx, [session]) => ({
    id: session.data.userId,
    name: session.data.name,
    role: session.data.role,
  }),
);
