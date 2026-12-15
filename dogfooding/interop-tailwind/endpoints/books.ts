import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { filterBooks } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";

const genreSchema = v.union([v.literal("essay"), v.literal("fiction"), v.literal("poetry")]);

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        finished: v.optional(v.coerce.boolean()),
        genre: v.optional(genreSchema),
      }),
    },
    method: "GET",
    output: v.object({
      items: v.array(
        v.object({
          author: v.string(),
          finished: v.boolean(),
          genre: genreSchema,
          pages: v.number(),
          slug: v.string(),
          title: v.string(),
        }),
      ),
      total: v.number(),
    }),
    path: "/api/books",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const items = filterBooks(ctx.books, input.query);
    return { items, total: items.length };
  },
);
