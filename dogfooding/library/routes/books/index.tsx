import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { sweepExpiredHolds } from "../../circulation.server.ts";
import { filterBooks, type BookSort } from "../../data.server.ts";
import { bookView } from "../../endpoints/books.ts";
import type { AppCtx } from "../../kamski.server.ts";

export const page = definePage({
  render: "server",
  cache: {
    tags: ["books"],
    ttlSeconds: 60,
    varyQuery: ["author", "available", "category", "q", "sort"],
  },
  load({ ctx, searchParams }: LoadContext<AppCtx>) {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const sortParam = searchParams.get("sort") ?? "title";
    const sort = SORTS.includes(sortParam as BookSort) ? (sortParam as BookSort) : "title";
    const availableOnly = searchParams.get("available") === "true";
    const books = filterBooks(ctx.books, {
      author: searchParams.get("author") ?? undefined,
      category: searchParams.get("category") ?? undefined,
      q: searchParams.get("q") ?? undefined,
      sort,
    })
      .map((book) => bookView(ctx.circulation, book))
      .filter((book) => !availableOnly || book.available > 0);
    return {
      availableOnly,
      books,
      category: searchParams.get("category") ?? "",
      q: searchParams.get("q") ?? "",
      sort,
      total: ctx.books.length,
    };
  },
});

const SORTS: BookSort[] = ["author", "title", "year"];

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
