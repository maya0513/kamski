import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { sessionRequirement } from "../server/auth.ts";
import { orderOutput } from "./orders.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    errors: {
      404: v.object({ error: v.literal("order_not_found") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: orderOutput,
    path: "/api/orders/[id]",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const order = await ctx.db.getOrder(session.data.userId, input.params.id);
    if (order === undefined) {
      return json(404, { error: "order_not_found" });
    }
    return order;
  },
);
