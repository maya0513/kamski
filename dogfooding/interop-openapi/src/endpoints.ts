import { defineEndpoint, json, v, withResponse } from "@kamski-js/backend";
import { filterBooks, sessions, slugify, type AppCtx, type Book } from "./books.ts";

const genreSchema = v.union([v.literal("essay"), v.literal("fiction"), v.literal("poetry")]);

export const bookOutput = v.object({
  author: v.string(),
  finished: v.boolean(),
  genre: genreSchema,
  pages: v.number({ int: true }),
  rating: v.union([v.number(), v.null()]),
  series: v.union([v.string(), v.null()]),
  slug: v.string(),
  subtitle: v.optional(v.string()),
  tags: v.array(v.string()),
  title: v.string(),
});

const session = sessions.sessionRequirement();
const csrf = sessions.csrfRequirement(session);

export const listBooks = defineEndpoint(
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

export const bookDetail = defineEndpoint(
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

export const createBook = defineEndpoint(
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

export const login = defineEndpoint(
  {
    auth: "public",
    errors: {
      401: v.object({ error: v.literal("invalid_credentials") }),
    },
    input: {
      body: v.object({
        email: v.string({ minLength: 3 }),
        password: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/login",
  },
  async (input) => {
    if (input.body.email !== "reader@example.com" || input.body.password !== "reading-card") {
      return json(401, { error: "invalid_credentials" });
    }
    const { csrfSetCookie, setCookie } = await sessions.createSession({ name: "Reader" });
    return withResponse({ name: "Reader" }, { setCookie: [setCookie, csrfSetCookie] });
  },
);

export const me = defineEndpoint(
  {
    auth: { requires: [session] },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/api/me",
  },
  (_input, _ctx: Readonly<AppCtx>, [sessionValue]) => ({ name: sessionValue.data.name }),
);

export const health = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ books: v.number({ int: true }), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ books: ctx.books.length, status: "ok" as const }),
);

export const endpoints = [listBooks, bookDetail, createBook, login, me, health];
