import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { sessions } from "../sessions.ts";

export const orderLineOutput = v.object({
  name: v.string(),
  price: v.number(),
  productId: v.string(),
  qty: v.number(),
});

export const orderOutput = v.object({
  address: v.string(),
  id: v.string(),
  lines: v.array(orderLineOutput),
  placedAt: v.string(),
  total: v.number(),
  userName: v.string(),
});

export default endpoint(
  {
    auth: { requires: [sessions.sessionRequirement()] },
    method: "GET",
    output: v.object({ orders: v.array(orderOutput) }),
    path: "/api/orders",
  },
  (_input, ctx: AppCtx, [session]) => ({
    orders: ctx.orders
      .filter((order) => order.userId === session.data.userId)
      .map((order) => ({
        address: order.address,
        id: order.id,
        lines: order.lines,
        placedAt: order.placedAt,
        total: order.total,
        userName: order.userName,
      })),
  }),
);
