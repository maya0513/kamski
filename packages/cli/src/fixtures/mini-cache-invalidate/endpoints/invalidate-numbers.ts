import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { numbersTag } from "../cache-tags.ts";

export default defineEndpoint(
  {
    auth: "public",
    invalidates: [numbersTag],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/invalidate-numbers",
  },
  () => ({ ok: true as const }),
);
