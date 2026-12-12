import type { LoadProps } from "@kamski-js/frontend";
import { articlePath, sortedArticles } from "../../data.ts";

export const mode = "ssg";
export const title = "Articles — Field Notes";
export const meta = {
  description: "Every Field Notes article, newest first.",
};

export function load() {
  return { articles: sortedArticles() };
}

export default function ArticlesIndex(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Articles</h1>
      <p>Dispatches from the riverbank, the ridge, the marsh, and the orchard, newest first.</p>
      <ul>
        {props.articles.map((article) => (
          <li key={article.id}>
            <a href={articlePath(article)}>{article.data.title}</a> — {article.data.topic},{" "}
            {article.data.date}
            <br />
            {article.data.description}
          </li>
        ))}
      </ul>
      <p>
        Subscribe via <a href="/articles.xml">the RSS feed</a>.
      </p>
    </main>
  );
}
