import { defineEndpoint, json, defineRequirement } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

const currentUser = defineRequirement<{ id: string; name: string }, AppCtx>(
  "currentUser",
  (request, ctx) => {
    if (request.headers.get("authorization") !== `Bearer ${ctx.token}`) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    return { ok: true, value: { id: "7", name: "Ada" } };
  },
);

export default defineEndpoint(
  {
    auth: { requires: [currentUser] },
    method: "GET",
    output: v.object({ id: v.string(), name: v.string() }),
    path: "/api/me",
  },
  (_input, _ctx, [user]) => user,
);
