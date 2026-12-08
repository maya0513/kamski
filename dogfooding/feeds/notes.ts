import { feed } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export default feed<AppCtx>(
  {
    description: "Field notes from the Saurus Institute dig sites and labs.",
    language: "en",
    link: "https://saurus.example/notes",
    path: "/notes.xml",
    title: "Saurus Institute field notes",
  },
  ({ ctx }) =>
    ctx.articles.map((article) => ({
      date: article.date,
      description: article.description,
      link: `https://saurus.example/notes/${article.slug}`,
      title: article.title,
    })),
);
