import { endpoint, v } from "@kamski-js/backend";
import { sessions } from "../sessions.ts";

export default endpoint(
  {
    auth: { requires: [sessions.sessionRequirement(), sessions.csrfRequirement()] },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/logout",
  },
  async (_input, _ctx, [session]) => {
    await session.destroy();
    return { ok: true };
  },
);
