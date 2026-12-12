export default function ApiDocs() {
  return (
    <main>
      <h1>Library API</h1>
      <p>
        The catalog is available as JSON, and the full endpoint set is described by a generated
        OpenAPI document. Public endpoints need no session, borrowing and reserving need a member
        session, and the circulation desk needs a librarian.
      </p>
      <ul>
        <li>
          <a href="/openapi.json">OpenAPI document (JSON)</a>
        </li>
        <li>
          <a href="/api/health">Health check</a>
        </li>
        <li>
          <a href="/api/books">All books</a>
        </li>
        <li>
          <a href="/api/books?available=true">Books on the shelf</a>
        </li>
        <li>
          <a href="/api/books/the-last-ferry">One book by slug</a>
        </li>
        <li>
          <a href="/api/authors">Authors</a>
        </li>
        <li>
          <a href="/api/categories">Categories</a>
        </li>
      </ul>
      <p>Query parameters for the books endpoint: q, category, author, available, and sort.</p>
    </main>
  );
}
