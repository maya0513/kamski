import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { findHall } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { hallOutput } from "./halls.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: { 404: v.object({ error: v.literal("hall_not_found") }) },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: hallOutput,
    path: "/api/halls/[id]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const hall = findHall(ctx.halls, input.params.id);
    if (hall === undefined) {
      return json(404, { error: "hall_not_found" });
    }
    return hall;
  },
);
