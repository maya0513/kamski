import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { allTags, articlesByTag } from "../../data.ts";
import { v } from "@kamski-js/validation";
import { ArticleList } from "../../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  params: v.object({ tag: v.string() }),
  getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
    return allTags(locale).map((summary) => ({ params: { tag: summary.tag } }));
  },
  load({ locale, params }: LoadContext<unknown, Locale, { tag: string }>) {
    const tag = params.tag;
    const articles = articlesByTag(tag, locale);
    if (articles.length === 0) {
      return notFound();
    }
    return { articles, locale, tag };
  },
  title: (props): string => `#${props.tag} — Field Notes`,
  meta: (props) => ({
    description: t(props.locale, "tagDescription", { tag: props.tag }),
  }),
});

export default function TagPage(props: PageProps<typeof page>) {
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
