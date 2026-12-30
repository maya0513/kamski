import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { authors, booksByAuthor } from "../../server/data.ts";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "static",
  params: v.object({ id: v.string() }),
  getStaticPaths(_context: StaticPathsContext<AppCtx>) {
    return authors.map((author) => ({ params: { id: author.id } }));
  },
  load({ params }: LoadContext<AppCtx, string, { id: string }>) {
    const author = authors.find((entry) => entry.id === params.id);
    if (author === undefined) {
      return notFound();
    }
    return { author, books: booksByAuthor(author.id) };
  },
  title: (props): string => `${props.author.name} — Maple Street Library`,
});

export default function AuthorPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.author.name}</h1>
      <p>Born {props.author.born}.</p>
      <p>{props.author.bio}</p>
      <h2>On our shelves</h2>
      <ul>
        {props.books.map((book) => (
          <li key={book.slug}>
            <a href={`/books/${book.slug}`}>{book.title}</a> ({book.year}, {book.categoryName})
            {book.seriesName === null ? "" : ` — ${book.seriesName} ${book.volume}`}
          </li>
        ))}
      </ul>
    </main>
  );
}
