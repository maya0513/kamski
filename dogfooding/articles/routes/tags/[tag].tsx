import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { allTags, articlesByTag } from "../../data.ts";
import { ArticleList } from "../../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";

export function getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return allTags(locale).map((summary) => ({ params: { tag: summary.tag } }));
}

export function load({ locale, params }: LoadContext<unknown, Locale>) {
  const tag = params.tag ?? "";
  const articles = articlesByTag(tag, locale);
  if (articles.length === 0) {
    return notFound();
  }
  return { articles, locale, tag };
}

export const title = (props: LoadProps<typeof load>): string => `#${props.tag} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "tagDescription", { tag: props.tag }),
});

export default function TagPage(props: LoadProps<typeof load>) {
  const locale = props.locale;
  return (
    <main>
      <h1>#{props.tag}</h1>
      <p>{t(locale, "tagArticles", { count: props.articles.length })}</p>
      <ArticleList articles={props.articles} locale={locale} />
      <p>
        <a href={localizedPath("/tags", locale)}>{t(locale, "allTags")}</a>
      </p>
    </main>
  );
}
