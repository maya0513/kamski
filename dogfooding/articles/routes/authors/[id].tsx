import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { getEntry } from "../../.kamski/content.ts";
import { articlesByAuthor, sortedAuthors } from "../../data.ts";
import { ArticleList } from "../../components/ArticleList.tsx";
import { localizedPath, t, type Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";

export function getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return sortedAuthors(locale).map((author) => ({ params: { id: author.id } }));
}

export function load({ locale, params }: LoadContext<unknown, Locale>) {
  const author = getEntry("authors", params.id ?? "", locale);
  if (author === undefined) {
    return notFound();
  }
  return { articles: articlesByAuthor(author.id, locale), author, locale };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.author.data.name} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "authorDescription", {
    beat: props.author.data.beat,
    name: props.author.data.name,
  }),
});

export default function AuthorPage(props: LoadProps<typeof load>) {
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
