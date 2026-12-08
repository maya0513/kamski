import { endpoint, v } from "@kamski-js/backend";
import { sessionStore, sessions } from "../sessions.ts";

export default endpoint(
  {
    auth: { requires: [sessions.sessionRequirement(), sessions.csrfRequirement()] },
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/logout",
  },
  async (_input, _ctx, [session]) => {
    await sessionStore.delete(session.id);
    const { setCookie } = await sessions.destroySession(new Request("http://localhost/api/logout"));
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json", "set-cookie": setCookie },
      status: 200,
    });
  },
);
