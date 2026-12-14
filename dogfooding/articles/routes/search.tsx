import { redirect, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { searchArticles } from "../data.ts";
import { ArticleList } from "../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export const mode = "ssr";
export const title = (props: LoadProps<typeof load>): string => t(props.locale, "searchTitle");
export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "searchDescription"),
});
export const cache = {
  tags: ["article-search"],
  ttlSeconds: 300,
  varyHeaders: ["accept-language"],
  varyQuery: ["q"],
};

export function load({ locale, request }: LoadContext<unknown, Locale>) {
  const url = new URL(request.url);
  const raw = url.searchParams.get("q");
  if (raw !== null && raw.trim() !== raw) {
    return redirect(
      `${localizedPath("/search", locale)}?q=${encodeURIComponent(raw.trim())}`,
    );
  }
  const query = raw ?? "";
  return { locale, query, results: searchArticles(query, locale) };
}

export default function SearchPage(props: LoadProps<typeof load>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "search")}</h1>
      <form action={localizedPath("/search", locale)} method="get">
        <label>
          {t(locale, "searchArticles")}{" "}
          <input
            aria-label={t(locale, "searchArticles")}
            defaultValue={props.query}
            name="q"
            type="search"
          />
        </label>
        <button type="submit">{t(locale, "search")}</button>
      </form>
      {props.query === "" ? (
        <p>{t(locale, "searchHint")}</p>
      ) : (
        <p>
          {t(locale, "articleMatches", { count: props.results.length, query: props.query })}
        </p>
      )}
      <ArticleList articles={props.results} locale={locale} />
    </main>
  );
}
