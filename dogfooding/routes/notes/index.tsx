import { articles } from "../../data.ts";

export default function NotesIndex() {
  return (
    <main>
      <h1>Field notes</h1>
      <p>Dispatches from the dig sites and the prep lab, published as static pages.</p>
      <ul>
        {articles.map((article) => (
          <li key={article.slug}>
            <a href={`/notes/${article.slug}`}>{article.title}</a> — {article.date}
            <br />
            {article.description}
          </li>
        ))}
      </ul>
      <p>
        Subscribe via <a href="/notes.xml">the RSS feed</a>.
      </p>
    </main>
  );
}
