import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

export default defineCollections({
  authors: defineCollection({ runtime: "server",
    dir: "content/authors",
    localized: true,
    schema: v.object({ name: v.string() }),
    type: "data",
  }),
  posts: defineCollection({ runtime: "server",
    dir: "content/posts",
    localized: true,
    schema: v.object({ author: reference("authors"), title: v.string() }),
    type: "content",
    trust: "author",
  }),
});
