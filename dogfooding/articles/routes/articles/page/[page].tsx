import {
  definePage,
  extraPageNumbers,
  notFound,
  type LoadContext,
  type StaticPathsContext,
  type PageProps,
} from "@kamski-js/frontend";
import { articlePage, totalPages } from "../../../data.ts";
import { ArticleList, PaginationNav } from "../../../components/ArticleList.tsx";
import { t, type Locale } from "#kamski/i18n";

export const page = definePage({
  render: "static",
  getStaticPaths({ locale }: StaticPathsContext<unknown, Locale>) {
    return extraPageNumbers(totalPages(locale)).map((page) => ({
      params: { page: String(page) },
    }));
  },
  load({ locale, params }: LoadContext<unknown, Locale>) {
    const raw = params.page ?? "";
    const page = Number(raw);
    if (!/^\d+$/u.test(raw) || page < 2 || page > totalPages(locale)) {
      return notFound();
    }
    return { ...articlePage(page, locale), locale };
  },
  title: (props): string => t(props.locale, "articlesPageTitle", { page: props.page }),
  meta: (props) => ({
    description: t(props.locale, "articlesPageDescription", {
      page: props.page,
      totalPages: props.totalPages,
    }),
  }),
});

export default function ArticlesPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "articlesHeading")}</h1>
      <ArticleList articles={props.articles} locale={props.locale} />
      <PaginationNav locale={props.locale} page={props.page} totalPages={props.totalPages} />
    </main>
  );
}
