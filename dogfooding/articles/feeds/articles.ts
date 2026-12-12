import { feed } from "@kamski-js/frontend";
import { articlePath, siteUrl, sortedArticles } from "../data.ts";

export default feed(
  {
    description: "Field Notes: slow observations of rivers, hills, wetlands, and orchards.",
    language: "en",
    link: `${siteUrl}/articles`,
    path: "/articles.xml",
    title: "Field Notes",
  },
  () =>
    sortedArticles().map((article) => ({
      date: article.data.date,
      description: article.data.description,
      link: `${siteUrl}${articlePath(article)}`,
      title: article.data.title,
    })),
);
