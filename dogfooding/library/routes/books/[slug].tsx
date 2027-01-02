import { definePage, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { bookTag, booksTag } from "../../server/cache-tags.ts";
import { sweepExpiredHolds } from "../../server/circulation.ts";
import { bookView } from "../../endpoints/books.ts";
import BookActions from "../../islands/BookActions.tsx";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "server",
  navigation: "swap",
  prefetch: { freshFor: "10s", on: "intent" },
  params: v.object({ slug: v.string() }),
  cache: { tags: [booksTag, bookTag], ttlSeconds: 60 },
  load({ ctx, params }: LoadContext<AppCtx, string, { slug: string }>) {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const book = ctx.books.find((entry) => entry.slug === params.slug);
    if (book === undefined) {
      return notFound();
    }
    return { book: bookView(ctx.circulation, book), generatedAt: Date.now() };
  },
  title: (props): string => `${props.book.title} — Maple Street Library`,
});

export default function BookPage(props: PageProps<typeof page>) {
  const { book } = props;
  return (
    <main>
      <p>
        <a href="/books">Books</a> /{" "}
        <a href={`/categories/${book.parentCategoryId}`}>{book.parentCategoryName}</a> /{" "}
        <a href={`/categories/${book.categoryId}`}>{book.categoryName}</a>
      </p>
      <h1>{book.title}</h1>
      <p>
        by <a href={`/authors/${book.authorId}`}>{book.authorName}</a>
        {book.seriesName === null ? "" : ` — ${book.seriesName}, volume ${book.volume}`}
      </p>
      <dl>
        <dt>Published</dt>
        <dd>
          {book.year}, {book.pages} pages, {book.format}
        </dd>
        <dt>Copies</dt>
        <dd>{book.copies}</dd>
        <dt>Availability</dt>
        <dd>
          {book.available > 0
            ? `${book.available} on the shelf`
            : "All copies are out or held for a reservation"}
          {book.queueLength > 0 ? ` (${book.queueLength} in the reservation queue)` : ""}
        </dd>
      </dl>
      <p>{book.summary}</p>
      <BookActions slug={book.slug} />
      <p>
        Availability as of {props.generatedAt}. This page is cached with the tags "books" and "book:
        {book.slug}"; borrowing, returning, and reserving invalidate both.
      </p>
    </main>
  );
}
