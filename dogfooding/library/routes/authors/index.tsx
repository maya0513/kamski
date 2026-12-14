import { definePage } from "@kamski-js/frontend";

import { authors } from "../../server/data.ts";

export const page = definePage({
  render: "static",
});

export default function Authors() {
  return (
    <main>
      <h1>Authors</h1>
      <ul>
        {authors.map((author) => (
          <li key={author.id}>
            <a href={`/authors/${author.id}`}>{author.name}</a> (born {author.born},{" "}
            {author.bookCount} titles on our shelves)
          </li>
        ))}
      </ul>
    </main>
  );
}
