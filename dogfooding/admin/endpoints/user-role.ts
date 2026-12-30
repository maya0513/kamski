import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import {
  adminRequirement,
  csrfRequirement,
  roleSchema,
  sessionRequirement,
} from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, adminRequirement] },
    errors: {
      400: v.object({ error: v.literal("cannot_change_own_role") }),
      404: v.object({ error: v.literal("user_not_found") }),
    },
    input: {
      body: v.object({ role: roleSchema }),
      params: v.object({ id: v.string({ minLength: 1 }) }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({ id: v.string(), role: roleSchema }),
    path: "/api/admin/users/[id]/role",
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    if (input.params.id === session.data.userId) {
      return json(400, { error: "cannot_change_own_role" });
    }
    const user = ctx.users.find((entry) => entry.id === input.params.id);
    if (user === undefined) {
      return json(404, { error: "user_not_found" });
    }
    const previous = user.role;
    user.role = input.body.role;
    user.authVersion += 1;
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "user.role",
      user.id,
      `${previous} -> ${user.role}`,
    );
    return { id: user.id, role: user.role };
  },
);
