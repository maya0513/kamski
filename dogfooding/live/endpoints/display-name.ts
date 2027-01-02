import { defineEndpoint, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    formResponse: { redirect: "/" },
    input: { body: v.object({ displayName: v.string({ minLength: 1 }) }) },
    invalidates: [],
    method: "POST",
    output: v.object({ displayName: v.string() }),
    path: "/api/display-name",
    transport: ["fetch", "form"],
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const { csrfSetCookie, setCookie } = await ctx.sessions.createSession({
      displayName: input.body.displayName,
    });
    return withResponse(
      { displayName: input.body.displayName },
      { setCookie: [setCookie, csrfSetCookie] },
    );
  },
);
