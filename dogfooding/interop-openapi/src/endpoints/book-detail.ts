import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { bookOutput } from "../endpoint-shared.ts";
import type { AppCtx } from "../books.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      404: v.object({ error: v.literal("book_not_found") }),
    },
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: bookOutput,
    path: "/api/books/[slug]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const book = ctx.books.find((entry) => entry.slug === input.params.slug);
    if (book === undefined) {
      return json(404, { error: "book_not_found" });
    }
    return book;
  },
);
