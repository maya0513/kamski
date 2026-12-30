import { defineCacheTag, definePage, redirect, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { searchArticles } from "../data.ts";
import { v } from "@kamski-js/validation";
import { ArticleList } from "../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "server",
  title: (props): string => t(props.locale, "searchTitle"),
  meta: (props) => ({
    description: t(props.locale, "searchDescription"),
  }),
  cache: {
    tags: [defineCacheTag("article-search")],
    ttlSeconds: 300,
    varyHeaders: ["accept-language"],
    varyQuery: ["q"],
  },
  searchParams: v.object({ q: v.optional(v.string()) }),
  load({
    locale,
    searchParams,
  }: LoadContext<unknown, Locale, Record<never, never>, { q?: string }>) {
    const raw = searchParams.q;
    if (raw !== undefined && raw.trim() !== raw) {
      return redirect(`${localizedPath("/search", locale)}?q=${encodeURIComponent(raw.trim())}`);
    }
    const query = raw ?? "";
    return { locale, query, results: searchArticles(query, locale) };
  },
});

export default function SearchPage(props: PageProps<typeof page>) {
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
        <p>{t(locale, "articleMatches", { count: props.results.length, query: props.query })}</p>
      )}
      <ArticleList articles={props.results} locale={locale} />
    </main>
  );
}
