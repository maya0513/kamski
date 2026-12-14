import { defineFeed, type FeedContext } from "@kamski-js/frontend";
import { articlePath, siteUrl, sortedArticles } from "../data.ts";
import type { Locale } from "../.kamski/i18n.ts";

export default defineFeed(
  {
    description: "Field Notes: slow observations of rivers, hills, wetlands, and orchards.",
    link: `${siteUrl}/articles`,
    path: "/articles.xml",
    title: "Field Notes",
  },
  ({ locale }: FeedContext<unknown, Locale>) =>
    sortedArticles(locale).map((article) => ({
      date: article.data.date,
      description: article.data.description,
      link: `${siteUrl}${articlePath(article, locale)}`,
      title: article.data.title,
    })),
);
