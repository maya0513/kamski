import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

export default defineCollections({
  authors: defineCollection({
    runtime: "server",
    dir: "content/authors",
    schema: v.object({
      bio: v.string(),
      born: v.number({ int: true, max: 2100, min: 1000 }),
      name: v.string(),
      position: v.number({ int: true, min: 1 }),
    }),
    type: "data",
  }),
  books: defineCollection({
    runtime: "server",
    dir: "content/books",
    schema: v.object({
      author: reference("authors"),
      category: reference("categories"),
      copies: v.number({ int: true, min: 1 }),
      format: v.union([v.literal("hardcover"), v.literal("paperback")]),
      pages: v.number({ int: true, min: 1 }),
      position: v.number({ int: true, min: 1 }),
      series: v.optional(reference("series")),
      summary: v.string(),
      title: v.string(),
      volume: v.optional(v.number({ int: true, min: 1 })),
      year: v.number({ int: true, max: 2100, min: 1000 }),
    }),
    type: "data",
  }),
  categories: defineCollection({
    runtime: "server",
    dir: "content/categories",
    schema: v.object({
      description: v.string(),
      name: v.string(),
      parent: v.optional(reference("categories")),
      position: v.number({ int: true, min: 1 }),
    }),
    type: "data",
  }),
  series: defineCollection({
    runtime: "server",
    dir: "content/series",
    schema: v.object({
      author: reference("authors"),
      name: v.string(),
      position: v.number({ int: true, min: 1 }),
    }),
    type: "data",
  }),
});
