import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

export default defineCollections({
  authors: defineCollection({
    dir: "content/authors",
    localized: true,
    schema: v.object({ name: v.string() }),
    type: "data",
  }),
  posts: defineCollection({
    dir: "content/posts",
    localized: true,
    schema: v.object({ author: reference("authors"), title: v.string() }),
    type: "content",
    trust: "author",
  }),
});
