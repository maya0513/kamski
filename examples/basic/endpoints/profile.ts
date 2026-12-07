import { endpoint, v } from "@kamski-js/backend";
import { sessions } from "../sessions.ts";

export default endpoint(
  {
    auth: { requires: [sessions.sessionRequirement(), sessions.csrfRequirement()] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/profile",
  },
  async (input, _ctx, [session]) => {
    await sessions.updateSession(session.id, { name: input.body.name });
    return { name: input.body.name };
  },
);
