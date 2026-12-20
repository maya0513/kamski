import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

export default defineCollections({
  articles: defineCollection({
    runtime: "server",
    type: "content",
    trust: "author",
    dir: "content/articles",
    localized: true,
    draft: "draft",
    search: ["title", "description", "topic", "tags", "body"],
    schema: v.object({
      title: v.string(),
      draft: v.boolean(),
      date: v.string({ pattern: /^\d{4}-\d{2}-\d{2}$/u }),
      description: v.string(),
      topic: v.string(),
      tags: v.array(v.string({ pattern: /^[a-z][a-z0-9-]*$/u })),
      author: reference("authors"),
    }),
  }),
  authors: defineCollection({
    runtime: "server",
    type: "data",
    dir: "content/authors",
    localized: true,
    schema: v.object({
      name: v.string(),
      beat: v.string(),
    }),
  }),
});
