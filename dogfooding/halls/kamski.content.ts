import { v } from "@kamski-js/core";
import { defineCollection, defineCollections } from "@kamski-js/frontend/content";

export default defineCollections({
  guides: defineCollection({
    type: "content",
    dir: "content/guides",
    localized: true,
    schema: v.object({
      title: v.string(),
      description: v.string(),
    }),
  }),
});
