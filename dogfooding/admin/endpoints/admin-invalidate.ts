import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { consoleStatusTag } from "../server/cache-tags.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: {
      requires: [sessionRequirement, csrfRequirement, adminRequirement],
    },
    invalidates: [consoleStatusTag],
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.literal("console-status") }),
    path: "/api/admin/cache/invalidate",
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => {
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "cache.invalidate",
      "console-status",
      "page cache tag invalidated",
    );
    return { ok: true as const, tag: "console-status" as const };
  },
);
