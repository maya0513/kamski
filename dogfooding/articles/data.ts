import { getCollection, type Entry } from "./.kamski/content.ts";

export type Article = Entry<"articles">;

export const siteUrl = "https://field-notes.example";

export function sortedArticles(): Article[] {
  return [...getCollection("articles")].sort((a, b) => b.data.date.localeCompare(a.data.date));
}

export function articlePath(article: Article): string {
  return `/articles/${article.id}`;
}
