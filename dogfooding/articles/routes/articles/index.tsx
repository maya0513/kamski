import type { LoadProps } from "@kamski-js/frontend";
import { articlePage } from "../../data.ts";
import { ArticleList, PaginationNav } from "../../lib/article-list.ts";

export const mode = "ssg";
export const title = "Articles — Field Notes";
export const meta = {
  description: "Every Field Notes article, newest first.",
};

export function load() {
  return articlePage(1);
}

export default function ArticlesIndex(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Articles</h1>
      <p>Dispatches from the riverbank, the ridge, the marsh, and the orchard, newest first.</p>
      <form action="/search" method="get">
        <label>
          Search articles <input aria-label="Search articles" name="q" type="search" />
        </label>
        <button type="submit">Search</button>
      </form>
      <ArticleList articles={props.articles} />
      <PaginationNav page={props.page} totalPages={props.totalPages} />
      <p>
        Browse by <a href="/tags">tag</a> or <a href="/authors">author</a>, or subscribe via{" "}
        <a href="/articles.xml">the RSS feed</a>.
      </p>
    </main>
  );
}
