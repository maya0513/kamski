import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { authors, categoryTree } from "../data.server.ts";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "static",
  load({ ctx }: LoadContext<AppCtx>) {
    return {
      authors: authors.length,
      books: ctx.books.length,
      copies: ctx.books.reduce((sum, book) => sum + book.copies, 0),
      newest: [...ctx.books].sort((a, b) => b.year - a.year).slice(0, 3),
      tree: categoryTree(),
    };
  },
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Maple Street Library</h1>
      <p>
        A fictional branch library with {props.books} titles ({props.copies} copies) by{" "}
        {props.authors} authors. Borrow for fourteen days, renew twice, and reserve what is out.
      </p>
      <section>
        <h2>Newest on the shelves</h2>
        <ul>
          {props.newest.map((book) => (
            <li key={book.slug}>
              <a href={`/books/${book.slug}`}>{book.title}</a> by{" "}
              <a href={`/authors/${book.authorId}`}>{book.authorName}</a> ({book.year})
            </li>
          ))}
        </ul>
        <p>
          <a href="/books">Browse the full catalog</a>
        </p>
      </section>
      <section>
        <h2>Categories</h2>
        <ul>
          {props.tree.map((node) => (
            <li key={node.category.id}>
              <a href={`/categories/${node.category.id}`}>{node.category.name}</a> (
              {node.category.bookCount})
              <ul>
                {node.children.map((child) => (
                  <li key={child.id}>
                    <a href={`/categories/${child.id}`}>{child.name}</a> ({child.bookCount})
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
