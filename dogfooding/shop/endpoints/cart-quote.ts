import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export const cartItemSchema = v.object({
  qty: v.number({ int: true, min: 1 }),
  slug: v.string({ minLength: 1 }),
});

export const quoteLineOutput = v.object({
  lineTotal: v.number(),
  name: v.string(),
  qty: v.number(),
  slug: v.string(),
  unitPrice: v.number(),
});

export const cartErrors = {
  400: v.union([
    v.object({ error: v.literal("unknown_product"), slug: v.string() }),
    v.object({
      error: v.union([v.literal("unknown_coupon"), v.literal("coupon_minimum")]),
    }),
  ]),
  409: v.union([
    v.object({ error: v.literal("insufficient_stock"), slug: v.string() }),
    v.object({ error: v.literal("coupon_exhausted") }),
  ]),
};

export function couponErrorStatus(error: string): number {
  return error === "coupon_exhausted" ? 409 : 400;
}

export default defineEndpoint(
  {
    auth: "public",
    errors: cartErrors,
    input: {
      body: v.object({
        couponCode: v.optional(v.string({ minLength: 1 })),
        items: v.array(cartItemSchema),
      }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({
      couponCode: v.union([v.string(), v.null()]),
      discount: v.number(),
      lines: v.array(quoteLineOutput),
      subtotal: v.number(),
      total: v.number(),
    }),
    path: "/api/cart/quote",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const lines: v.Infer<typeof quoteLineOutput>[] = [];
    let subtotal = 0;
    for (const item of input.body.items) {
      const product = ctx.products.find((entry) => entry.slug === item.slug);
      if (product === undefined) {
        return json(400, { error: "unknown_product", slug: item.slug });
      }
      const lineTotal = product.price * item.qty;
      lines.push({
        lineTotal,
        name: product.name,
        qty: item.qty,
        slug: product.slug,
        unitPrice: product.price,
      });
      subtotal += lineTotal;
    }
    const wanted = new Map<string, number>();
    for (const line of lines) {
      wanted.set(line.slug, (wanted.get(line.slug) ?? 0) + line.qty);
    }
    const stock = await ctx.db.stockLevels();
    for (const [slug, qty] of wanted) {
      if (qty > (stock[slug] ?? 0)) {
        return json(409, { error: "insufficient_stock", slug });
      }
    }
    let discount = 0;
    if (input.body.couponCode !== undefined) {
      const check = await ctx.db.checkCoupon(input.body.couponCode, subtotal);
      if (!check.ok) {
        return json(couponErrorStatus(check.error), { error: check.error });
      }
      discount = check.discount;
    }
    return {
      couponCode: input.body.couponCode ?? null,
      discount,
      lines,
      subtotal,
      total: subtotal - discount,
    };
  },
);
