import { Image, Slot, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import {
  allTags,
  articleDate,
  articlePath,
  authorPath,
  authorSummaries,
  sortedArticles,
  tagPath,
} from "../data.ts";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export const mode = "ssg";
export const title = (props: LoadProps<typeof load>): string => t(props.locale, "siteTitle");
export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "homeDescription"),
});

export function load({ locale }: LoadContext<unknown, Locale>) {
  const all = sortedArticles(locale);
  return {
    articles: all.slice(0, 3),
    authors: authorSummaries(locale),
    locale,
    tags: allTags(locale),
    total: all.length,
  };
}

export default function Home(props: LoadProps<typeof load>) {
  const locale = props.locale;
  return (
    <>
      <Slot name="aside">
        <p>{t(locale, "fieldNote")}</p>
      </Slot>
      <main>
        <h1>{t(locale, "siteTitle")}</h1>
        <p>{t(locale, "homeIntro")}</p>
        <Image alt="The valley below the ridge at first light" loading="eager" src="cover.png" />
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
                <a href={tagPath(summary.tag, locale)}>#{summary.tag}</a> ({summary.count}){" "}
              </span>
            ))}
          </p>
          <p>
            {t(locale, "writtenBy", {
              names: props.authors.map((summary) => summary.author.data.name).join(", "),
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
