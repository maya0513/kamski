import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import {
  availableCopies,
  queueLength,
  sweepExpiredHolds,
  type CirculationState,
} from "../server/circulation.ts";
import { filterBooks, type Book } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";

export const bookOutput = v.object({
  authorId: v.string(),
  authorName: v.string(),
  available: v.number(),
  categoryId: v.string(),
  categoryName: v.string(),
  copies: v.number(),
  format: v.union([v.literal("hardcover"), v.literal("paperback")]),
  pages: v.number(),
  parentCategoryId: v.string(),
  parentCategoryName: v.string(),
  queueLength: v.number(),
  seriesId: v.union([v.string(), v.null()]),
  seriesName: v.union([v.string(), v.null()]),
  slug: v.string(),
  summary: v.string(),
  title: v.string(),
  volume: v.union([v.number(), v.null()]),
  year: v.number(),
});

export function bookView(state: CirculationState, book: Book) {
  return {
    ...book,
    available: availableCopies(state, book),
    queueLength: queueLength(state, book.slug),
  };
}

const sortSchema = v.union([v.literal("author"), v.literal("title"), v.literal("year")]);

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        author: v.optional(v.string()),
        available: v.optional(v.coerce.boolean()),
        category: v.optional(v.string()),
        q: v.optional(v.string()),
        sort: v.optional(sortSchema),
      }),
    },
    method: "GET",
    output: v.object({ items: v.array(bookOutput), total: v.number() }),
    path: "/api/books",
  },
  (input, ctx: Readonly<AppCtx>) => {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const items = filterBooks(ctx.books, input.query)
      .map((book) => bookView(ctx.circulation, book))
      .filter((book) => input.query.available !== true || book.available > 0);
    return { items, total: items.length };
  },
);
