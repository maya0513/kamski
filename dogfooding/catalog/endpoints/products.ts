import { defineEndpoint, paginate } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { filterProducts, PRODUCTS_PER_PAGE } from "../data.ts";
import type { AppCtx } from "../kamski.server.ts";

const categorySchema = v.union([
  v.literal("kitchen"),
  v.literal("lighting"),
  v.literal("furniture"),
  v.literal("textiles"),
  v.literal("decor"),
]);

const subcategorySchema = v.union([
  v.literal("cookware"),
  v.literal("tableware"),
  v.literal("table-lamps"),
  v.literal("floor-lamps"),
  v.literal("tables"),
  v.literal("storage"),
  v.literal("soft-furnishings"),
  v.literal("curtains"),
  v.literal("vases"),
  v.literal("objects"),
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

const priceBandSchema = v.union([
  v.literal("under-5000"),
  v.literal("5000-9999"),
  v.literal("10000-19999"),
  v.literal("20000-plus"),
]);

const sortSchema = v.union([
  v.literal("featured"),
  v.literal("price-asc"),
  v.literal("price-desc"),
  v.literal("rating"),
  v.literal("name"),
]);

export const productOutput = v.object({
  category: categorySchema,
  categoryName: v.string(),
  description: v.string(),
  featured: v.boolean(),
  image: v.string(),
  material: materialSchema,
  name: v.string(),
  price: v.number(),
  rating: v.number(),
  slug: v.string(),
  stock: v.number(),
  subcategory: subcategorySchema,
  subcategoryName: v.string(),
});

export default defineEndpoint(
  {
    auth: "public",
    cors: {
      exposeHeaders: ["x-request-id"],
      maxAge: 600,
      origins: ["https://partner.example"],
    },
    input: {
      query: v.object({
        category: v.optional(v.array(categorySchema)),
        inStock: v.optional(v.coerce.boolean()),
        material: v.optional(materialSchema),
        maxPrice: v.optional(v.coerce.number({ min: 0 })),
        minPrice: v.optional(v.coerce.number({ min: 0 })),
        page: v.optional(v.coerce.number({ int: true, min: 1 })),
        perPage: v.optional(v.coerce.number({ int: true, max: 100, min: 1 })),
        priceBand: v.optional(priceBandSchema),
        q: v.optional(v.string()),
        sort: v.optional(sortSchema),
        subcategory: v.optional(subcategorySchema),
      }),
    },
    method: "GET",
    output: v.object({
      items: v.array(productOutput),
      page: v.number(),
      perPage: v.number(),
      total: v.number(),
      totalPages: v.number(),
    }),
    path: "/api/products",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const filtered = filterProducts(ctx.products, input.query);
    return paginate(filtered, {
      page: input.query.page ?? 1,
      perPage: input.query.perPage ?? PRODUCTS_PER_PAGE,
    });
  },
);
