import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

export default defineCollections({
  categories: defineCollection({
    runtime: "server",
    type: "data",
    dir: "content/categories",
    schema: v.object({
      name: v.string(),
      description: v.string(),
      parent: v.optional(reference("categories")),
      position: v.number({ int: true, min: 1 }),
    }),
  }),
  products: defineCollection({
    runtime: "server",
    type: "data",
    dir: "content/products",
    schema: v.object({
      name: v.string(),
      category: reference("categories"),
      material: v.union([
        v.literal("ceramic"),
        v.literal("steel"),
        v.literal("glass"),
        v.literal("oak"),
        v.literal("paper"),
        v.literal("linen"),
        v.literal("wool"),
      ]),
      price: v.number({ int: true, min: 0 }),
      stock: v.number({ int: true, min: 0 }),
      rating: v.number({ min: 0, max: 5 }),
      featured: v.boolean(),
      description: v.string(),
      image: v.string(),
      position: v.number({ int: true, min: 1 }),
    }),
  }),
});
