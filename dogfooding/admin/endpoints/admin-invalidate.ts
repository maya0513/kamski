import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { invalidatePageCache } from "#kamski/page-cache";
import { recordAudit } from "../server/audit.ts";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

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
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    await invalidatePageCache([input.body.tag]);
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "cache.invalidate",
      input.body.tag,
      "page cache tag invalidated",
    );
    return { ok: true as const, tag: input.body.tag };
  },
);
