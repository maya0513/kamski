import { defineEndpoint, v } from "@kamski-js/backend";
import { csrfRequirement, sessionRequirement } from "../auth.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/logout",
  },
  async (_input, _ctx, [session]) => {
    await session.destroy();
    return { ok: true };
  },
);
