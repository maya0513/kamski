import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";
import { productOutput } from "./products.ts";

export default defineEndpoint(
  {
    auth: "public",
    cors: {
      exposeHeaders: ["x-request-id"],
      maxAge: 600,
      origins: ["https://partner.example"],
    },
    errors: {
      404: v.object({ error: v.literal("product_not_found") }),
    },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: productOutput,
    path: "/api/products/[slug]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const product = ctx.products.find((entry) => entry.slug === input.params.slug);
    if (product === undefined) {
      return json(404, { error: "product_not_found" });
    }
    return product;
  },
);
