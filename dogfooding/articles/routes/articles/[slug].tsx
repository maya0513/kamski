import {
  definePage,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "#kamski/content";
import { v } from "@kamski-js/validation";
import { articleDate, articlePath, authorPath, relatedArticles, tagPath } from "../../data.ts";
import { t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  params: v.object({ slug: v.string() }),
  getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
    return getCollection("articles", locale).map((article) => ({
      params: { slug: article.id },
    }));
  },
  load({ locale, params }: LoadContext<unknown, Locale, { slug: string }>) {
    const article = getEntry("articles", params.slug, locale);
    if (article === undefined) {
      return notFound();
    }
    return {
      article,
      author: resolveReference(article.data.author, locale),
      locale,
      related: relatedArticles(article, locale),
    };
  },
  title: (props): string => `${props.article.data.title} — Field Notes`,
  meta: (props) => ({
    canonical: articlePath(props.article, props.locale),
    description: props.article.data.description,
    ogImage: true,
    structuredData: {
      "@type": "Article",
      author: { "@type": "Person", name: props.author.data.name },
      datePublished: props.article.data.date,
      description: props.article.data.description,
      headline: props.article.data.title,
    },
    type: "article",
  }),
});

export default function ArticlePage(props: PageProps<typeof page>) {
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
