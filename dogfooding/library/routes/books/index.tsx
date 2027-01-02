import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { booksTag } from "../../server/cache-tags.ts";
import { sweepExpiredHolds } from "../../server/circulation.ts";
import { filterBooks, type BookSort } from "../../server/data.ts";
import { bookView } from "../../endpoints/books.ts";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  cache: {
    tags: [booksTag],
    ttlSeconds: 60,
    varyQuery: ["author", "available", "category", "q", "sort"],
  },
  searchParams: v.object({
    author: v.optional(v.string()),
    available: v.default(v.coerce.boolean(), false),
    category: v.optional(v.string()),
    q: v.optional(v.string()),
    sort: v.default(v.union([v.literal("author"), v.literal("title"), v.literal("year")]), "title"),
  }),
  load({
    ctx,
    searchParams,
  }: LoadContext<
    AppCtx,
    string,
    Record<string, string>,
    { author?: string; available: boolean; category?: string; q?: string; sort: BookSort }
  >) {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const sort = searchParams.sort;
    const availableOnly = searchParams.available;
    const books = filterBooks(ctx.books, {
      author: searchParams.author,
      category: searchParams.category,
      q: searchParams.q,
      sort,
    })
      .map((book) => bookView(ctx.circulation, book))
      .filter((book) => !availableOnly || book.available > 0);
    return {
      availableOnly,
      books,
      category: searchParams.category ?? "",
      q: searchParams.q ?? "",
      sort,
      total: ctx.books.length,
    };
  },
});

export default function Books(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Books</h1>
      <p>
        {props.books.length} of {props.total} titles shown. Availability is live: copies on loan or
        held for a reservation are not on the shelf.
      </p>
      <form action="/books" method="get">
        <label>
          Search <input defaultValue={props.q} name="q" type="search" />
        </label>
        <label>
          Category <input defaultValue={props.category} name="category" type="text" />
        </label>
        <label>
          Sort{" "}
          <select name="sort">
            <option selected={props.sort === "title"} value="title">
              Title
            </option>
            <option selected={props.sort === "author"} value="author">
              Author
            </option>
            <option selected={props.sort === "year"} value="year">
              Newest
            </option>
          </select>
        </label>
        <label>
          <input checked={props.availableOnly} name="available" type="checkbox" value="true" /> On
          the shelf only
        </label>
        <button type="submit">Filter</button>
      </form>
      <ul>
        {props.books.map((book) => (
          <li key={book.slug}>
            <a href={`/books/${book.slug}`}>{book.title}</a> by {book.authorName} (
            {book.parentCategoryName} / {book.categoryName}, {book.year}) —{" "}
            {book.available > 0 ? `${book.available} on the shelf` : "all copies out"}
            {book.queueLength > 0 ? `, ${book.queueLength} waiting` : ""}
          </li>
        ))}
      </ul>
    </main>
  );
}
