import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { allTags, articlesByTag } from "../../data.ts";
import { ArticleList } from "../../lib/article-list.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return allTags().map((summary) => ({ params: { tag: summary.tag } }));
}

export function load({ params }: LoadContext) {
  const tag = params.tag ?? "";
  const articles = articlesByTag(tag);
  if (articles.length === 0) {
    return notFound();
  }
  return { articles, tag };
}

export const title = (props: LoadProps<typeof load>): string => `#${props.tag} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: `Field Notes articles tagged ${props.tag}.`,
});

export default function TagPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>#{props.tag}</h1>
      <p>
        {props.articles.length} {props.articles.length === 1 ? "article" : "articles"} with this
        tag, newest first.
      </p>
      <ArticleList articles={props.articles} />
      <p>
        <a href="/tags">All tags</a>
      </p>
    </main>
  );
}
