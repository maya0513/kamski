import { endpoint, v } from "@kamski-js/backend";
import { sessions } from "../sessions.ts";

export default endpoint(
  {
    auth: "public",
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ csrf: v.string(), name: v.string() }),
    path: "/api/login",
  },
  async (input) => {
    const { session, setCookie } = await sessions.createSession({ name: input.body.name });
    const csrf = await sessions.issueCsrfToken(session.id);
    return new Response(JSON.stringify({ csrf, name: input.body.name }), {
      headers: { "content-type": "application/json", "set-cookie": setCookie },
      status: 200,
    });
  },
);
