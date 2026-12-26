import { definePage, Image, Slot, type LoadContext, type PageProps } from "@kamski-js/frontend";
import {
  allTags,
  articleDate,
  authorNames,
  articlePath,
  authorPath,
  authorSummaries,
  sortedArticles,
  tagCount,
  tagPath,
} from "../data.ts";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  title: (props): string => t(props.locale, "siteTitle"),
  meta: (props) => ({
    description: t(props.locale, "homeDescription"),
  }),
  load({ locale }: LoadContext<unknown, Locale>) {
    const all = sortedArticles(locale);
    return {
      articles: all.slice(0, 3),
      authors: authorSummaries(locale),
      locale,
      tags: allTags(locale),
      total: all.length,
    };
  },
});

export default function Home(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <>
      <Slot name="aside">
        <p>{t(locale, "fieldNote")}</p>
      </Slot>
      <main>
        <h1>{t(locale, "siteTitle")}</h1>
        <p>{t(locale, "homeIntro")}</p>
        <Image alt="The valley below the ridge at first light" aspectRatio="16 / 9" loading="eager" position="center 30%" src="cover.png" />
        <section>
          <h2>{t(locale, "homeLatest")}</h2>
          <ul>
            {props.articles.map((article) => (
              <li key={article.id}>
                <a href={articlePath(article, locale)}>{article.data.title}</a> —{" "}
                {article.data.topic}, {articleDate(article, locale)}
                <br />
                {article.data.description}
              </li>
            ))}
          </ul>
          <p>
            {t(locale, "homeSummary", { count: props.total })}{" "}
            <a href={localizedPath("/articles", locale)}>{t(locale, "allArticles")}</a>,{" "}
            <a href={localizedPath("/search", locale)}>{t(locale, "search")}</a>,{" "}
            {t(locale, "orSubscribe")}{" "}
            <a href={localizedPath("/articles.xml", locale)}>{t(locale, "rssFeed")}</a>.
          </p>
          <p>
            {t(locale, "tagsLabel")}{" "}
            {props.tags.map((summary) => (
              <span key={summary.tag}>
                <a href={tagPath(summary.tag, locale)}>#{summary.tag}</a> ({tagCount(summary.count, locale)}){" "}
              </span>
            ))}
          </p>
          <p>
            {t(locale, "writtenBy", {
              names: authorNames(
                props.authors.map((summary) => summary.author.data.name),
                locale,
              ),
            })}{" "}
            <a href={localizedPath("/authors", locale)}>{t(locale, "authors")}</a>
          </p>
          <ul>
            {props.authors.map((summary) => (
              <li key={summary.author.id}>
                <a href={authorPath(summary.author, locale)}>{summary.author.data.name}</a>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>{t(locale, "howWeWork")}</h2>
          <p>{t(locale, "howWeWorkBody")}</p>
          <Image alt="A well-worn field notebook" src="notebook.png" />
        </section>
      </main>
    </>
  );
}
