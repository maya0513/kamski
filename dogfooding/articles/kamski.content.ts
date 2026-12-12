import { v } from "@kamski-js/backend";
import { defineCollection, defineCollections, reference } from "@kamski-js/frontend/content";

export default defineCollections({
  articles: defineCollection({
    type: "content",
    dir: "content/articles",
    schema: v.object({
      title: v.string(),
      date: v.string({ pattern: /^\d{4}-\d{2}-\d{2}$/u }),
      description: v.string(),
      topic: v.string(),
      author: reference("authors"),
    }),
  }),
  authors: defineCollection({
    type: "data",
    dir: "content/authors",
    schema: v.object({
      name: v.string(),
      beat: v.string(),
    }),
  }),
});
