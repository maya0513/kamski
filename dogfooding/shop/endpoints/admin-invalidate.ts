import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { shopNoticeTag } from "../server/cache-tags.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    invalidates: [shopNoticeTag],
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.literal("shop-notice") }),
    path: "/api/admin/cache/invalidate",
  },
  () => ({ ok: true as const, tag: "shop-notice" as const }),
);
