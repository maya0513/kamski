import { endpoint, v } from "@kamski-js/backend";
import { invalidatePageCache } from "../.kamski/page-cache.ts";
import { adminRequirement } from "../auth.ts";
import { sessions } from "../sessions.ts";

export default endpoint(
  {
    auth: {
      requires: [sessions.sessionRequirement(), sessions.csrfRequirement(), adminRequirement],
    },
    input: { body: v.object({ tag: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.string() }),
    path: "/api/admin/cache/invalidate",
  },
  (input) => {
    invalidatePageCache([input.body.tag]);
    return { ok: true as const, tag: input.body.tag };
  },
);
