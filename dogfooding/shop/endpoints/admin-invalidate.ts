import { defineEndpoint, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../auth.server.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    input: { body: v.object({ tag: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.string() }),
    path: "/api/admin/cache/invalidate",
  },
  async (input) => {
    await invalidatePageCache([input.body.tag]);
    return { ok: true as const, tag: input.body.tag };
  },
);
