import { h } from "preact";
import { articleDate, articlePath, tagPath, type Article } from "../data.ts";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export function ArticleList(props: { articles: Article[]; locale: Locale }) {
  const locale = props.locale;
  return h(
    "ul",
    null,
    props.articles.map((article) =>
      h(
        "li",
        { key: article.id },
        h("a", { href: articlePath(article, locale) }, article.data.title),
        ` — ${article.data.topic}, ${articleDate(article, locale)}`,
        h("br", null),
        article.data.description,
        h("br", null),
        article.data.tags.map((tag) =>
          h("span", { key: tag }, h("a", { href: tagPath(tag, locale) }, `#${tag}`), " "),
        ),
      ),
    ),
  );
}

export function pageHref(page: number, locale: Locale = "en"): string {
  return localizedPath(page === 1 ? "/articles" : `/articles/page/${page}`, locale);
}

export function PaginationNav(props: { locale: Locale; page: number; totalPages: number }) {
  const locale = props.locale;
  return h(
    "nav",
    { "aria-label": t(locale, "paginationLabel") },
    props.page > 1
      ? h("a", { href: pageHref(props.page - 1, locale) }, t(locale, "newerArticles"))
      : null,
    h("span", null, t(locale, "pageOf", { page: props.page, totalPages: props.totalPages })),
    props.page < props.totalPages
      ? h("a", { href: pageHref(props.page + 1, locale) }, t(locale, "olderArticles"))
      : null,
  );
}
