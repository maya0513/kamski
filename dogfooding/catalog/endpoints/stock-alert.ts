import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: { 404: v.object({ error: v.literal("product_not_found") }) },
    formResponse: { redirect: "/products/[slug]" },
    input: {
      body: v.object({ email: v.email() }),
      params: v.object({ slug: v.string({ minLength: 1 }) }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({ email: v.email(), slug: v.string() }),
    path: "/api/products/[slug]/stock-alert",
    status: 201,
    transport: ["form"],
  },
  (input, ctx: AppCtx) => {
    const product = ctx.products.find((entry) => entry.slug === input.params.slug);
    if (product === undefined) {
      return json(404, { error: "product_not_found" });
    }
    ctx.stockAlerts.push({ email: input.body.email, slug: product.slug });
    return { email: input.body.email, slug: product.slug };
  },
);
