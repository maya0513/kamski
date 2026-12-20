import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections } from "@kamski-js/content";

export default defineCollections({
  guides: defineCollection({
    runtime: "build",
    type: "content",
    trust: "author",
    dir: "content/guides",
    localized: true,
    schema: v.object({
      title: v.string(),
      description: v.string(),
    }),
  }),
});
