import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { getEntry } from "../../.kamski/content.ts";
import { articlesByAuthor, sortedAuthors } from "../../data.ts";
import { ArticleList } from "../../lib/article-list.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return sortedAuthors().map((author) => ({ params: { id: author.id } }));
}

export function load({ params }: LoadContext) {
  const author = getEntry("authors", params.id ?? "");
  if (author === undefined) {
    return notFound();
  }
  return { articles: articlesByAuthor(author.id), author };
}

export const title = (props: LoadProps<typeof load>): string =>
  `${props.author.data.name} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: `Field Notes articles by ${props.author.data.name}, who watches ${props.author.data.beat}.`,
});

export default function AuthorPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>{props.author.data.name}</h1>
      <p>
        {props.author.data.name} watches {props.author.data.beat}. {props.articles.length} articles
        so far, newest first.
      </p>
      <ArticleList articles={props.articles} />
      <p>
        <a href="/authors">All authors</a>
      </p>
    </main>
  );
}
