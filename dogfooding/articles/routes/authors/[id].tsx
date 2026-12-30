import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { getEntry } from "#kamski/content";
import { v } from "@kamski-js/validation";
import { articlesByAuthor, sortedAuthors } from "../../data.ts";
import { ArticleList } from "../../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  params: v.object({ id: v.string() }),
  getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
    return sortedAuthors(locale).map((author) => ({ params: { id: author.id } }));
  },
  load({ locale, params }: LoadContext<unknown, Locale, { id: string }>) {
    const author = getEntry("authors", params.id, locale);
    if (author === undefined) {
      return notFound();
    }
    return { articles: articlesByAuthor(author.id, locale), author, locale };
  },
  title: (props): string => `${props.author.data.name} — Field Notes`,
  meta: (props) => ({
    description: t(props.locale, "authorDescription", {
      beat: props.author.data.beat,
      name: props.author.data.name,
    }),
  }),
});

export default function AuthorPage(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{props.author.data.name}</h1>
      <p>
        {t(locale, "authorArticles", {
          beat: props.author.data.beat,
          count: props.articles.length,
          name: props.author.data.name,
        })}
      </p>
      <ArticleList articles={props.articles} locale={locale} />
      <p>
        <a href={localizedPath("/authors", locale)}>{t(locale, "allAuthors")}</a>
      </p>
    </main>
  );
}
