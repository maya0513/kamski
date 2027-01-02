import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { articlePage } from "../../data.ts";
import { ArticleList, PaginationNav } from "../../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  title: (props): string => `${t(props.locale, "articlesHeading")} — Field Notes`,
  meta: (props) => ({
    description: t(props.locale, "articlesIntro"),
  }),
  load({ locale }: LoadContext<unknown, Locale>) {
    return { ...articlePage(1, locale), locale };
  },
});

export default function ArticlesIndex(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "articlesHeading")}</h1>
      <p>{t(locale, "articlesIntro")}</p>
      <form action={localizedPath("/search", locale)} method="get">
        <label>
          {t(locale, "searchArticles")}{" "}
          <input aria-label={t(locale, "searchArticles")} name="q" type="search" />
        </label>
        <button type="submit">{t(locale, "search")}</button>
      </form>
      <ArticleList articles={props.articles} locale={locale} />
      <PaginationNav locale={locale} page={props.page} totalPages={props.totalPages} />
      <p>
        {t(locale, "browseBy")} <a href={localizedPath("/tags", locale)}>{t(locale, "tags")}</a>{" "}
        <a href={localizedPath("/authors", locale)}>{t(locale, "authors")}</a>,{" "}
        {t(locale, "orSubscribe")}{" "}
        <a href={localizedPath("/articles.xml", locale)}>{t(locale, "rssFeed")}</a>.
      </p>
    </main>
  );
}
