import { notFound, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import { articlePage, extraPageNumbers, totalPages } from "../../../data.ts";
import { ArticleList, PaginationNav } from "../../../lib/article-list.ts";

export const mode = "ssg";

export function getStaticPaths() {
  return extraPageNumbers().map((page) => ({ params: { page: String(page) } }));
}

export function load({ params }: LoadContext) {
  const raw = params.page ?? "";
  const page = Number(raw);
  if (!/^\d+$/u.test(raw) || page < 2 || page > totalPages()) {
    return notFound();
  }
  return articlePage(page);
}

export const title = (props: LoadProps<typeof load>): string =>
  `Articles, page ${props.page} — Field Notes`;

export const meta = (props: LoadProps<typeof load>) => ({
  description: `Field Notes articles, page ${props.page} of ${props.totalPages}, newest first.`,
});

export default function ArticlesPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Articles</h1>
      <ArticleList articles={props.articles} />
      <PaginationNav page={props.page} totalPages={props.totalPages} />
    </main>
  );
}
