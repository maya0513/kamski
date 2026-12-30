import { defineEndpoint, json, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { sessions } from "../books.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      401: v.object({ error: v.literal("invalid_credentials") }),
    },
    input: {
      body: v.object({
        email: v.email(),
        password: v.string({ minLength: 1 }),
      }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/login",
  },
  async (input) => {
    if (input.body.email !== "reader@example.com" || input.body.password !== "reading-card") {
      return json(401, { error: "invalid_credentials" });
    }
    const { csrfSetCookie, setCookie } = await sessions.createSession({ name: "Reader" });
    return withResponse({ name: "Reader" }, { setCookie: [setCookie, csrfSetCookie] });
  },
);
