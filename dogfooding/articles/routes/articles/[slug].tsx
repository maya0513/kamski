import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "../../.kamski/content.ts";
import { articlePath, authorPath, relatedArticles, tagPath } from "../../data.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return getCollection("articles").map((article) => ({ params: { slug: article.id } }));
}

export function load({ params }: LoadContext) {
  const article = getEntry("articles", params.slug ?? "");
  if (article === undefined) {
    return notFound();
  }
  return {
    article,
    author: resolveReference(article.data.author),
    related: relatedArticles(article),
  };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.article.data.title} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: props.article.data.description,
});

export default function ArticlePage(props: LoadProps<typeof load>) {
  const { article, author, related } = props;
  return (
    <main>
      <p>
        {article.data.topic} — {article.data.date}, by{" "}
        <a href={authorPath(author)}>{author.data.name}</a> ({author.data.beat})
      </p>
      <p>
        {article.data.tags.map((tag) => (
          <span key={tag}>
            <a href={tagPath(tag)}>#{tag}</a>{" "}
          </span>
        ))}
      </p>
      <div dangerouslySetInnerHTML={{ __html: article.html }} />
      <section>
        <h2>Related articles</h2>
        <ul>
          {related.map((other) => (
            <li key={other.id}>
              <a href={articlePath(other)}>{other.data.title}</a> — {other.data.date}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
