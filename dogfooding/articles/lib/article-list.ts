import { h } from "preact";
import { articlePath, tagPath, type Article } from "../data.ts";

export function ArticleList(props: { articles: Article[] }) {
  return h(
    "ul",
    null,
    props.articles.map((article) =>
      h(
        "li",
        { key: article.id },
        h("a", { href: articlePath(article) }, article.data.title),
        ` — ${article.data.topic}, ${article.data.date}`,
        h("br", null),
        article.data.description,
        h("br", null),
        article.data.tags.map((tag) =>
          h("span", { key: tag }, h("a", { href: tagPath(tag) }, `#${tag}`), " "),
        ),
      ),
    ),
  );
}

export function pageHref(page: number): string {
  return page === 1 ? "/articles" : `/articles/page/${page}`;
}

export function PaginationNav(props: { page: number; totalPages: number }) {
  return h(
    "nav",
    { "aria-label": "Article pages" },
    props.page > 1 ? h("a", { href: pageHref(props.page - 1) }, "Newer articles") : null,
    h("span", null, `Page ${props.page} of ${props.totalPages}`),
    props.page < props.totalPages
      ? h("a", { href: pageHref(props.page + 1) }, "Older articles")
      : null,
  );
}
