import { defineCacheTag, defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    invalidates: [defineCacheTag("missing")],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/invalidate-missing",
  },
  () => ({ ok: true as const }),
);
