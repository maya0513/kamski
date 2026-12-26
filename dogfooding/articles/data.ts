import { paginate } from "@kamski-js/core";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { getCollection, searchCollection, type Entry } from "#kamski/content";
import { formatters, localizedPath, type Locale } from "#kamski/i18n";

export type Article = Entry<"articles">;
export type Author = Entry<"authors">;

export const siteUrl = "https://field-notes.example";
export const PAGE_SIZE = 5;

export function sortedArticles(locale: Locale = "en"): Article[] {
  return [...getCollection("articles", locale)].sort((a, b) =>
    b.data.date.localeCompare(a.data.date),
  );
}

export function sortedAuthors(locale: Locale = "en"): Author[] {
  return [...getCollection("authors", locale)].sort((a, b) =>
    a.data.name.localeCompare(b.data.name, locale),
  );
}

// The path builders are typed from the generated route table
// (`.kamski/types.d.ts`): renaming a dynamic route breaks these
// signatures at typecheck time instead of producing dead links.
export function articlePath(article: Article, locale: Locale = "en"): string {
  const path: `/articles/${RouteParams<"/articles/[slug]">["slug"]}` = `/articles/${article.id}`;
  return localizedPath(path, locale);
}

export function tagPath(tag: string, locale: Locale = "en"): string {
  const path: `/tags/${RouteParams<"/tags/[tag]">["tag"]}` = `/tags/${tag}`;
  return localizedPath(path, locale);
}

export function authorPath(author: Author, locale: Locale = "en"): string {
  const path: `/authors/${RouteParams<"/authors/[id]">["id"]}` = `/authors/${author.id}`;
  return localizedPath(path, locale);
}

export interface TagSummary {
  tag: string;
  count: number;
}

export function allTags(locale: Locale = "en"): TagSummary[] {
  const counts = new Map<string, number>();
  for (const article of sortedArticles(locale)) {
    for (const tag of article.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ count, tag }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

export function articlesByTag(tag: string, locale: Locale = "en"): Article[] {
  return sortedArticles(locale).filter((article) => article.data.tags.includes(tag));
}

export function articlesByAuthor(authorId: string, locale: Locale = "en"): Article[] {
  return sortedArticles(locale).filter((article) => article.data.author.id === authorId);
}

export interface AuthorSummary {
  author: Author;
  count: number;
}

export function authorSummaries(locale: Locale = "en"): AuthorSummary[] {
  return sortedAuthors(locale).map((author) => ({
    author,
    count: articlesByAuthor(author.id, locale).length,
  }));
}

export type ArticlePage = {
  articles: Article[];
  page: number;
  totalPages: number;
};

export function totalPages(locale: Locale = "en"): number {
  return paginate(sortedArticles(locale), { page: 1, perPage: PAGE_SIZE }).totalPages;
}

export function articlePage(page: number, locale: Locale = "en"): ArticlePage {
  const result = paginate(sortedArticles(locale), { page, perPage: PAGE_SIZE });
  return { articles: result.items, page: result.page, totalPages: result.totalPages };
}

export function searchArticles(query: string, locale: Locale = "en"): Article[] {
  if (query.trim() === "") {
    return [];
  }
  const ranked = searchCollection("articles", query, locale).map((result) => result.entry);
  const seen = new Set(ranked.map((article) => article.id));
  const authorNames = new Map(sortedAuthors(locale).map((author) => [author.id, author.data.name]));
  const byAuthor = sortedArticles(locale).filter(
    (article) =>
      !seen.has(article.id) &&
      (authorNames.get(article.data.author.id) as string)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return [...ranked, ...byAuthor];
}

export function relatedArticles(article: Article, locale: Locale = "en"): Article[] {
  return sortedArticles(locale)
    .filter(
      (other) =>
        other.id !== article.id && other.data.tags.some((tag) => article.data.tags.includes(tag)),
    )
    .slice(0, 3);
}

export function articleDate(article: Article, locale: Locale = "en"): string {
  return formatters(locale).date(new Date(`${article.data.date}T00:00:00Z`), {
    dateStyle: "medium",
    timeZone: "UTC",
  });
}

export function authorNames(names: readonly string[], locale: Locale = "en"): string {
  return formatters(locale).list(names);
}

export function tagCount(count: number, locale: Locale = "en"): string {
  return formatters(locale).number(count);
}
