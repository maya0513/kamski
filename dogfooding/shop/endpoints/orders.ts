import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { sessionRequirement } from "../server/auth.ts";

export const orderLineOutput = v.object({
  name: v.string(),
  price: v.number(),
  productId: v.string(),
  qty: v.number(),
});

export const orderOutput = v.object({
  address: v.string(),
  couponCode: v.union([v.string(), v.null()]),
  discount: v.number(),
  id: v.string(),
  lines: v.array(orderLineOutput),
  placedAt: v.string(),
  status: v.union([v.literal("cancelled"), v.literal("paid"), v.literal("placed")]),
  subtotal: v.number(),
  total: v.number(),
  userName: v.string(),
});

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    input: {
      query: v.object({
        page: v.optional(v.coerce.number({ int: true, min: 1 })),
        perPage: v.optional(v.coerce.number({ int: true, max: 50, min: 1 })),
      }),
    },
    method: "GET",
    output: v.object({
      orders: v.array(orderOutput),
      page: v.number(),
      perPage: v.number(),
      total: v.number(),
    }),
    path: "/api/orders",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const page = input.query.page ?? 1;
    const perPage = input.query.perPage ?? 10;
    const { orders, total } = await ctx.db.listOrders(session.data.userId, page, perPage);
    return { orders, page, perPage, total };
  },
);
