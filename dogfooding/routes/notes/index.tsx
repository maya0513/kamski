import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { articles: ctx.articles };
}

export default function NotesIndex(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Field notes</h1>
      <p>Dispatches from the dig sites and the prep lab, published as static pages.</p>
      <ul>
        {props.articles.map((article) => (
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
