import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/frontend/content";

export default defineCollections({
  authors: defineCollection({
    type: "data",
    dir: "content/authors",
    schema: v.object({
      name: v.string(),
      role: v.string(),
    }),
  }),
  posts: defineCollection({
    type: "content",
    dir: "content/posts",
    schema: v.object({
      title: v.string(),
      date: v.string(),
      author: reference("authors"),
      tags: v.optional(v.array(v.string())),
    }),
  }),
});
