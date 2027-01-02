import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { orderOutput } from "./orders.ts";
import { productTag, productsTag } from "../server/cache-tags.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    errors: {
      404: v.object({ error: v.literal("order_not_found") }),
      409: v.object({
        error: v.union([v.literal("already_cancelled"), v.literal("already_paid")]),
      }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    invalidates: ({ result }) => [
      productsTag,
      ...result.lines.map((line) => productTag.for({ slug: line.productId })),
    ],
    method: "POST",
    output: orderOutput,
    path: "/api/orders/[id]/cancel",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const result = await ctx.db.cancelOrder(session.data.userId, input.params.id);
    if (!result.ok) {
      return json(result.error === "order_not_found" ? 404 : 409, { error: result.error });
    }
    return result.order;
  },
);
