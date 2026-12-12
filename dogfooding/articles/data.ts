import type { RouteParams } from "@kamski-js/frontend/routes";
import { getCollection, type Entry } from "./.kamski/content.ts";

export type Article = Entry<"articles">;
export type Author = Entry<"authors">;

export const siteUrl = "https://field-notes.example";
export const PAGE_SIZE = 5;

export function sortedArticles(): Article[] {
  return [...getCollection("articles")].sort((a, b) => b.data.date.localeCompare(a.data.date));
}

export function sortedAuthors(): Author[] {
  return [...getCollection("authors")].sort((a, b) => a.data.name.localeCompare(b.data.name));
}

// The path builders are typed from the generated route table
// (`.kamski/types.d.ts`): renaming a dynamic route breaks these
// signatures at typecheck time instead of producing dead links.
export function articlePath(
  article: Article,
): `/articles/${RouteParams<"/articles/[slug]">["slug"]}` {
  return `/articles/${article.id}`;
}

export function tagPath(tag: string): `/tags/${RouteParams<"/tags/[tag]">["tag"]}` {
  return `/tags/${tag}`;
}

export function authorPath(author: Author): `/authors/${RouteParams<"/authors/[id]">["id"]}` {
  return `/authors/${author.id}`;
}

export interface TagSummary {
  tag: string;
  count: number;
}

export function allTags(): TagSummary[] {
  const counts = new Map<string, number>();
  for (const article of sortedArticles()) {
    for (const tag of article.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ count, tag }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
}

export function articlesByTag(tag: string): Article[] {
  return sortedArticles().filter((article) => article.data.tags.includes(tag));
}

export function articlesByAuthor(authorId: string): Article[] {
  return sortedArticles().filter((article) => article.data.author.id === authorId);
}

export interface AuthorSummary {
  author: Author;
  count: number;
}

export function authorSummaries(): AuthorSummary[] {
  return sortedAuthors().map((author) => ({
    author,
    count: articlesByAuthor(author.id).length,
  }));
}

export type ArticlePage = {
  articles: Article[];
  page: number;
  totalPages: number;
};

export function totalPages(): number {
  return Math.ceil(sortedArticles().length / PAGE_SIZE);
}

export function articlePage(page: number): ArticlePage {
  const all = sortedArticles();
  return {
    articles: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    page,
    totalPages: Math.ceil(all.length / PAGE_SIZE),
  };
}

export function extraPageNumbers(): number[] {
  return Array.from({ length: totalPages() - 1 }, (_value, index) => index + 2);
}

export function searchArticles(query: string): Article[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((term) => term.length > 0);
  if (terms.length === 0) {
    return [];
  }
  const authorNames = new Map(sortedAuthors().map((author) => [author.id, author.data.name]));
  return sortedArticles().filter((article) => {
    const haystack = [
      article.data.title,
      article.data.description,
      article.data.topic,
      article.data.tags.join(" "),
      authorNames.get(article.data.author.id) as string,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function relatedArticles(article: Article): Article[] {
  return sortedArticles()
    .filter(
      (other) =>
        other.id !== article.id && other.data.tags.some((tag) => article.data.tags.includes(tag)),
    )
    .slice(0, 3);
}
