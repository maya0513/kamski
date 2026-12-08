export default function Research() {
  return (
    <main>
      <h1>Researcher data API</h1>
      <p>
        The specimen catalog is available as JSON for researchers, with pagination and the full
        filter set. The API is described by a generated OpenAPI document.
      </p>
      <ul>
        <li>
          <a href="/openapi.json">OpenAPI document (JSON)</a>
        </li>
        <li>
          <a href="/api/research/specimens?page=1&perPage=3">Specimens, page 1</a>
        </li>
        <li>
          <a href="/api/specimens?era=Cretaceous&diet=carnivore">Cretaceous carnivores</a>
        </li>
        <li>
          <a href="/api/specimens/tyrannosaurus">One specimen by slug</a>
        </li>
      </ul>
      <p>
        Query parameters for the catalog endpoint: era (repeatable), diet, maxLength (metres), and q
        (name search). The research endpoint takes page and perPage.
      </p>
    </main>
  );
}
