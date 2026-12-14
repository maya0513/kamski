import { defineEndpoint, v } from "@kamski-js/backend";
import { recordAudit } from "../audit.server.ts";
import { csrfRequirement, sessionRequirement } from "../auth.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/logout",
  },
  async (_input, ctx: Readonly<AppCtx>, [session]) => {
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "logout",
      session.data.userId,
      session.data.name,
    );
    await session.destroy();
    return { ok: true };
  },
);
