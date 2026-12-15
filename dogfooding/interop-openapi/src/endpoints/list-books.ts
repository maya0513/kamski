import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { bookOutput, genreSchema } from "../endpoint-shared.ts";
import { filterBooks, type AppCtx } from "../books.ts";

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        finished: v.optional(v.coerce.boolean()),
        genre: v.optional(genreSchema),
        minPages: v.optional(v.coerce.number({ int: true, min: 0 })),
        q: v.optional(v.string()),
        tags: v.optional(v.array(v.string())),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(bookOutput), total: v.number({ int: true }) }),
    path: "/api/books",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const items = filterBooks(ctx.books, input.query);
    return { items, total: items.length };
  },
);
