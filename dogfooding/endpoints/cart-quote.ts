import { endpoint, json, v } from "@kamski-js/backend";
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

export default endpoint(
  {
    auth: "public",
    input: { body: v.object({ items: v.array(cartItemSchema) }) },
    method: "POST",
    output: v.object({ lines: v.array(quoteLineOutput), total: v.number() }),
    path: "/api/cart/quote",
  },
  (input, ctx: AppCtx) => {
    const lines: {
      lineTotal: number;
      name: string;
      qty: number;
      slug: string;
      unitPrice: number;
    }[] = [];
    let total = 0;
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
      total += lineTotal;
    }
    return { lines, total };
  },
);
