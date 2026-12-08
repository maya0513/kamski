import { endpoint, json, v } from "@kamski-js/backend";
import type { Order, Product } from "../data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { csrfRequirement, sessionRequirement } from "../auth.ts";
import { cartItemSchema } from "./cart-quote.ts";
import { orderOutput } from "./orders.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    input: {
      body: v.object({
        address: v.string({ minLength: 1 }),
        items: v.array(cartItemSchema),
        name: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: orderOutput,
    path: "/api/orders",
  },
  (input, ctx: AppCtx, [session]) => {
    if (input.body.items.length === 0) {
      return json(400, { error: "empty_cart" });
    }
    const picked = new Map<string, { product: Product; qty: number }>();
    for (const item of input.body.items) {
      const product = ctx.products.find((entry) => entry.slug === item.slug);
      if (product === undefined) {
        return json(400, { error: "unknown_product", slug: item.slug });
      }
      const existing = picked.get(item.slug);
      const qty = (existing === undefined ? 0 : existing.qty) + item.qty;
      if (product.stock < qty) {
        return json(409, { error: "insufficient_stock", slug: item.slug });
      }
      picked.set(item.slug, { product, qty });
    }
    const lines: Order["lines"] = [];
    let total = 0;
    for (const { product, qty } of picked.values()) {
      product.stock -= qty;
      lines.push({ name: product.name, price: product.price, productId: product.slug, qty });
      total += product.price * qty;
    }
    const order: Order = {
      address: input.body.address,
      id: `order-${ctx.nextOrderSeq}`,
      lines,
      placedAt: new Date().toISOString(),
      total,
      userId: session.data.userId,
      userName: input.body.name,
    };
    ctx.nextOrderSeq += 1;
    ctx.orders.push(order);
    return {
      address: order.address,
      id: order.id,
      lines: order.lines,
      placedAt: order.placedAt,
      total: order.total,
      userName: order.userName,
    };
  },
);
