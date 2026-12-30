import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { bookOutput, csrf, genreSchema, session } from "../endpoint-shared.ts";
import { slugify, type AppCtx, type Book } from "../books.ts";

export default defineEndpoint(
  {
    auth: { requires: [session, csrf] },
    input: {
      body: v.object({
        author: v.string({ minLength: 1 }),
        finished: v.boolean(),
        genre: genreSchema,
        pages: v.number({ int: true, min: 1 }),
        rating: v.optional(v.number({ max: 5, min: 0 })),
        series: v.union([v.string(), v.null()]),
        subtitle: v.optional(v.string()),
        tags: v.array(v.string()),
        title: v.string({ minLength: 1 }),
      }),
    },
    invalidates: [],
    method: "POST",
    output: bookOutput,
    status: 201,
    path: "/api/books",
  },
  (input, ctx: AppCtx) => {
    const book: Book = {
      author: input.body.author,
      finished: input.body.finished,
      genre: input.body.genre,
      pages: input.body.pages,
      rating: input.body.rating ?? null,
      series: input.body.series,
      slug: slugify(input.body.title),
      tags: input.body.tags,
      title: input.body.title,
      ...(input.body.subtitle === undefined ? {} : { subtitle: input.body.subtitle }),
    };
    ctx.books.push(book);
    return book;
  },
);
