import {
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import { articlePage, extraPageNumbers, totalPages } from "../../../data.ts";
import { ArticleList, PaginationNav } from "../../../components/ArticleList.tsx";
import { t, type Locale } from "../../../.kamski/i18n.ts";

export const mode = "ssg";

export function getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
  return extraPageNumbers(locale).map((page) => ({ params: { page: String(page) } }));
}

export function load({ locale, params }: LoadContext<unknown, Locale>) {
  const raw = params.page ?? "";
  const page = Number(raw);
  if (!/^\d+$/u.test(raw) || page < 2 || page > totalPages(locale)) {
    return notFound();
  }
  return { ...articlePage(page, locale), locale };
}

export const title = (props: LoadProps<typeof load>): string =>
  t(props.locale, "articlesPageTitle", { page: props.page });

export const meta = (props: LoadProps<typeof load>) => ({
  description: t(props.locale, "articlesPageDescription", {
    page: props.page,
    totalPages: props.totalPages,
  }),
});

export default function ArticlesPage(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>{t(props.locale, "articlesHeading")}</h1>
      <ArticleList articles={props.articles} locale={props.locale} />
      <PaginationNav locale={props.locale} page={props.page} totalPages={props.totalPages} />
    </main>
  );
}
