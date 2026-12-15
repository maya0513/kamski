import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { authors } from "../server/data.ts";

export const authorOutput = v.object({
  bio: v.string(),
  born: v.number(),
  bookCount: v.number(),
  id: v.string(),
  name: v.string(),
});

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ items: v.array(authorOutput), total: v.number() }),
    path: "/api/authors",
  },
  () => ({ items: authors, total: authors.length }),
);
