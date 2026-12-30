import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { booksInCategory, categories } from "../../server/data.ts";
import type { AppCtx } from "../../kamski.server.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  render: "static",
  params: v.object({ id: v.string() }),
  getStaticPaths(_context: StaticPathsContext<AppCtx>) {
    return categories.map((category) => ({ params: { id: category.id } }));
  },
  load({ params }: LoadContext<AppCtx, string, { id: string }>) {
    const category = categories.find((entry) => entry.id === params.id);
    if (category === undefined) {
      return notFound();
    }
    return {
      books: booksInCategory(category.id),
      category,
      children: categories.filter((child) => child.parentId === category.id),
    };
  },
  title: (props): string => `${props.category.name} — Maple Street Library`,
  meta: (props) => ({
    description: props.category.description,
  }),
});

export default function CategoryPage(props: PageProps<typeof page>) {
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
