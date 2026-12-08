import { feed } from "@kamski-js/frontend";
import { articles } from "../data.ts";

export default feed(
  {
    description: "Field notes from the Saurus Institute dig sites and labs.",
    language: "en",
    link: "https://saurus.example/notes",
    path: "/notes.xml",
    title: "Saurus Institute field notes",
  },
  () =>
    articles.map((article) => ({
      date: article.date,
      description: article.description,
      link: `https://saurus.example/notes/${article.slug}`,
      title: article.title,
    })),
);
