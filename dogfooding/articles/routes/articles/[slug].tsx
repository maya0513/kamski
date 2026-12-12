import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { getCollection, getEntry, resolveReference } from "../../.kamski/content.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return getCollection("articles").map((article) => ({ params: { slug: article.id } }));
}

export function load({ params }: LoadContext) {
  const article = getEntry("articles", params.slug ?? "");
  if (article === undefined) {
    return notFound();
  }
  return { article, author: resolveReference(article.data.author) };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.article.data.title} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: props.article.data.description,
});

export default function ArticlePage(props: LoadProps<typeof load>) {
  const { article, author } = props;
  return (
    <main>
      <p>
        {article.data.topic} — {article.data.date}, by {author.data.name} ({author.data.beat})
      </p>
      <div dangerouslySetInnerHTML={{ __html: article.html }} />
    </main>
  );
}
