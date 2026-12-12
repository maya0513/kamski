import { v } from "@kamski-js/backend";
import { defineCollection, defineCollections } from "@kamski-js/frontend/content";

export default defineCollections({
  products: defineCollection({
    type: "data",
    dir: "content/products",
    schema: v.object({
      name: v.string(),
      category: v.union([
        v.literal("kitchen"),
        v.literal("lighting"),
        v.literal("furniture"),
        v.literal("textiles"),
        v.literal("decor"),
      ]),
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
