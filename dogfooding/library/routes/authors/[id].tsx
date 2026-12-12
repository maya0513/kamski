import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { authors, booksByAuthor } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths(_context: StaticPathsContext<AppCtx>) {
  return authors.map((author) => ({ params: { id: author.id } }));
}

export function load({ params }: LoadContext<AppCtx>) {
  const author = authors.find((entry) => entry.id === params.id);
  if (author === undefined) {
    return notFound();
  }
  return { author, books: booksByAuthor(author.id) };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.author.name} — Maple Street Library`;

export default function AuthorPage(props: LoadProps<typeof load>) {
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
