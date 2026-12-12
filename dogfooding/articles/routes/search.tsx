import { redirect, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { searchArticles } from "../data.ts";
import { ArticleList } from "../lib/article-list.ts";

export const mode = "ssr";
export const title = "Search — Field Notes";
export const meta = {
  description: "Search Field Notes articles by word, topic, tag, or author.",
};
export const cache = {
  tags: ["article-search"],
  ttlSeconds: 300,
  varyHeaders: ["accept-language"],
  varyQuery: ["q"],
};

export function load({ request }: LoadContext) {
  const url = new URL(request.url);
  const raw = url.searchParams.get("q");
  if (raw !== null && raw.trim() !== raw) {
    return redirect(`/search?q=${encodeURIComponent(raw.trim())}`);
  }
  const query = raw ?? "";
  const japanese = (request.headers.get("accept-language") ?? "").toLowerCase().startsWith("ja");
  return { japanese, query, results: searchArticles(query) };
}

export default function SearchPage(props: LoadProps<typeof load>) {
  const heading = props.japanese ? "検索結果" : "Search";
  return (
    <main>
      <h1>{heading}</h1>
      <form action="/search" method="get">
        <label>
          Search articles{" "}
          <input aria-label="Search articles" defaultValue={props.query} name="q" type="search" />
        </label>
        <button type="submit">Search</button>
      </form>
      {props.query === "" ? (
        <p>Search by word, topic, tag, or author name. Try “river”, “winter”, or “Sora”.</p>
      ) : (
        <p>
          {props.results.length} {props.results.length === 1 ? "article matches" : "articles match"}{" "}
          “{props.query}”.
        </p>
      )}
      <ArticleList articles={props.results} />
    </main>
  );
}
