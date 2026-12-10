import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

const categorySchema = v.union([
  v.literal("kitchen"),
  v.literal("lighting"),
  v.literal("furniture"),
  v.literal("textiles"),
  v.literal("decor"),
]);

const materialSchema = v.union([
  v.literal("ceramic"),
  v.literal("steel"),
  v.literal("glass"),
  v.literal("oak"),
  v.literal("paper"),
  v.literal("linen"),
  v.literal("wool"),
]);

export const productOutput = v.object({
  category: categorySchema,
  description: v.string(),
  featured: v.boolean(),
  image: v.string(),
  material: materialSchema,
  name: v.string(),
  price: v.number(),
  rating: v.number(),
  slug: v.string(),
  stock: v.number(),
});

export default endpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        category: v.optional(v.array(categorySchema)),
        inStock: v.optional(v.coerce.boolean()),
        material: v.optional(materialSchema),
        maxPrice: v.optional(v.coerce.number({ min: 0 })),
        q: v.optional(v.string()),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(productOutput), total: v.number() }),
    path: "/api/products",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const { category, inStock, material, maxPrice, q } = input.query;
    const items = ctx.products.filter((product) => {
      if (category !== undefined && !category.includes(product.category)) {
        return false;
      }
      if (material !== undefined && product.material !== material) {
        return false;
      }
      if (maxPrice !== undefined && product.price > maxPrice) {
        return false;
      }
      if (inStock === true && product.stock === 0) {
        return false;
      }
      if (q !== undefined && !product.name.toLowerCase().includes(q.toLowerCase())) {
        return false;
      }
      return true;
    });
    return { items, total: items.length };
  },
);
