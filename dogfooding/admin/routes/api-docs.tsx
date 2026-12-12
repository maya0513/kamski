export default function ApiDocs() {
  return (
    <main>
      <h1>Console API</h1>
      <p>
        The records catalog is available as JSON with pagination, and the full endpoint set is
        described by a generated OpenAPI document. Public endpoints need no session, account
        endpoints need a session, and administrator endpoints need the admin role.
      </p>
      <ul>
        <li>
          <a href="/openapi.json">OpenAPI document (JSON)</a>
        </li>
        <li>
          <a href="/api/health">Health check</a>
        </li>
        <li>
          <a href="/api/records?page=1&perPage=3">Records, page 1</a>
        </li>
        <li>
          <a href="/api/records?status=active">Active records</a>
        </li>
        <li>
          <a href="/api/records/record-1">One record by id</a>
        </li>
        <li>
          <a href="/api/records?q=access&perPage=5">Records matching a search term</a>
        </li>
      </ul>
      <p>Query parameters for the records endpoint: page, perPage, status, and q.</p>
    </main>
  );
}
