import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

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
    trust: "author",
    dir: "content/posts",
    schema: v.object({
      title: v.string(),
      date: v.string(),
      author: reference("authors"),
      tags: v.optional(v.array(v.string())),
    }),
  }),
});
