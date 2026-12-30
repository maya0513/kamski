import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ tag: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/invalidate",
  },
  async (input) => {
    await invalidatePageCache([input.body.tag]);
    return { ok: true as const };
  },
);
