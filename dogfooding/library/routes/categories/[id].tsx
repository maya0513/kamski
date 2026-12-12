import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { booksInCategory, categories } from "../../data.ts";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths(_context: StaticPathsContext<AppCtx>) {
  return categories.map((category) => ({ params: { id: category.id } }));
}

export function load({ params }: LoadContext<AppCtx>) {
  const category = categories.find((entry) => entry.id === params.id);
  if (category === undefined) {
    return notFound();
  }
  return {
    books: booksInCategory(category.id),
    category,
    children: categories.filter((child) => child.parentId === category.id),
  };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.category.name} — Maple Street Library`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: props.category.description,
});

export default function CategoryPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <p>
        <a href="/books">Books</a>
        {props.category.parentId === null ? null : (
          <span>
            {" / "}
            <a href={`/categories/${props.category.parentId}`}>{props.category.parentName}</a>
          </span>
        )}
        {" / "}
        {props.category.name}
      </p>
      <h1>{props.category.name}</h1>
      <p>{props.category.description}</p>
      {props.children.length === 0 ? null : (
        <ul>
          {props.children.map((child) => (
            <li key={child.id}>
              <a href={`/categories/${child.id}`}>{child.name}</a> ({child.bookCount})
            </li>
          ))}
        </ul>
      )}
      <p>{props.books.length} titles in this category.</p>
      <ul>
        {props.books.map((book) => (
          <li key={book.slug}>
            <a href={`/books/${book.slug}`}>{book.title}</a> by {book.authorName} ({book.year})
          </li>
        ))}
      </ul>
    </main>
  );
}
