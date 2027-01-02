import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { OrderLine } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import { cartErrors, cartItemSchema, couponErrorStatus } from "./cart-quote.ts";
import { orderOutput } from "./orders.ts";
import { productTag, productsTag } from "../server/cache-tags.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    errors: cartErrors,
    idempotency: {
      maxStoredResponseBytes: 65_536,
      principal: (_input, _ctx, [session]) => session.data.userId,
      retainCompletedMs: 86_400_000,
      retainPendingMs: 60_000,
      store: (ctx: Readonly<AppCtx>) => ctx.idempotencyStore,
    },
    input: {
      body: v.object({
        address: v.string({ minLength: 1 }),
        couponCode: v.optional(v.string({ minLength: 1 })),
        items: v.array(cartItemSchema, { minLength: 1 }),
        name: v.string({ minLength: 1 }),
      }),
    },
    invalidates: ({ result }) => [
      productsTag,
      ...result.lines.map((line) => productTag.for({ slug: line.productId })),
    ],
    method: "POST",
    output: orderOutput,
    path: "/api/orders",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const picked = new Map<string, OrderLine>();
    let subtotal = 0;
    for (const item of input.body.items) {
      const product = ctx.products.find((entry) => entry.slug === item.slug);
      if (product === undefined) {
        return json(400, { error: "unknown_product", slug: item.slug });
      }
      const existing = picked.get(item.slug);
      if (existing === undefined) {
        picked.set(item.slug, {
          name: product.name,
          price: product.price,
          productId: product.slug,
          qty: item.qty,
        });
      } else {
        existing.qty += item.qty;
      }
      subtotal += product.price * item.qty;
    }
    const result = await ctx.db.placeOrder({
      address: input.body.address,
      couponCode: input.body.couponCode,
      lines: [...picked.values()],
      subtotal,
      userId: session.data.userId,
      userName: input.body.name,
    });
    if (!result.ok) {
      if (result.error === "insufficient_stock") {
        return json(409, { error: result.error, slug: result.slug });
      }
      return json(couponErrorStatus(result.error), { error: result.error });
    }
    return result.order;
  },
);
