import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    input: { body: v.object({ tag: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.string() }),
    path: "/api/admin/cache/invalidate",
  },
  async (input) => {
    await invalidatePageCache([input.body.tag]);
    return { ok: true as const, tag: input.body.tag };
  },
);
