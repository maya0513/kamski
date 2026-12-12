import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "../../.kamski/content.ts";
import { articleDate, articlePath, authorPath, relatedArticles, tagPath } from "../../data.ts";
import { t, type Locale } from "../../.kamski/i18n.ts";

export const mode = "ssg";

export function getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return getCollection("articles", locale).map((article) => ({
    params: { slug: article.id },
  }));
}

export function load({ locale, params }: LoadContext<unknown, Locale>) {
  const article = getEntry("articles", params.slug ?? "", locale);
  if (article === undefined) {
    return notFound();
  }
  return {
    article,
    author: resolveReference(article.data.author, locale),
    locale,
    related: relatedArticles(article, locale),
  };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.article.data.title} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: props.article.data.description,
});

export default function ArticlePage(props: LoadProps<typeof load>) {
  const { article, author, locale, related } = props;
  return (
    <main>
      <p>
        {article.data.topic} — {articleDate(article, locale)},{" "}
        <a href={authorPath(author, locale)}>{author.data.name}</a> ({author.data.beat})
      </p>
      <p>
        {article.data.tags.map((tag) => (
          <span key={tag}>
            <a href={tagPath(tag, locale)}>#{tag}</a>{" "}
          </span>
        ))}
      </p>
      <div dangerouslySetInnerHTML={{ __html: article.html }} />
      <section>
        <h2>{t(locale, "relatedArticles")}</h2>
        <ul>
          {related.map((other) => (
            <li key={other.id}>
              <a href={articlePath(other, locale)}>{other.data.title}</a> —{" "}
              {articleDate(other, locale)}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
