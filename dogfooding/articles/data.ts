export interface Article {
  slug: string;
  title: string;
  date: string;
  description: string;
  topic: string;
}

export const siteUrl = "https://field-notes.example";

export const articles: Article[] = [
  {
    slug: "reading-a-riverbank",
    title: "Reading a riverbank",
    date: "2026-11-18",
    description:
      "Cut banks, point bars, and the quiet handwriting a river leaves on its own edges.",
    topic: "Rivers",
  },
  {
    slug: "walking-the-ridge-line",
    title: "Walking the ridge line",
    date: "2026-11-27",
    description:
      "A slow traverse above the valley, where the path, the wind, and the watershed all agree.",
    topic: "Hills",
  },
  {
    slug: "night-sky-over-the-marsh",
    title: "Night sky over the marsh",
    date: "2026-12-03",
    description:
      "Frogs, mist, and a sky with no streetlights in it: notes from a December night watch.",
    topic: "Wetlands",
  },
  {
    slug: "the-orchard-in-winter",
    title: "The orchard in winter",
    date: "2026-12-10",
    description:
      "Pruning, grafting plans, and what bare branches reveal about the year that just ended.",
    topic: "Seasons",
  },
];

export function sortedArticles(): Article[] {
  return [...articles].sort((a, b) => b.date.localeCompare(a.date));
}

export function articlePath(article: Article): string {
  return `/articles/${article.slug}`;
}
