import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { categories } from "../server/data.ts";

export const categoryOutput = v.object({
  bookCount: v.number(),
  description: v.string(),
  id: v.string(),
  name: v.string(),
  parentId: v.union([v.string(), v.null()]),
  parentName: v.union([v.string(), v.null()]),
});

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ items: v.array(categoryOutput), total: v.number() }),
    path: "/api/categories",
  },
  () => ({ items: categories, total: categories.length }),
);
