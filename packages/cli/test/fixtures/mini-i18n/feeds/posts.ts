import { defineFeed } from "@kamski-js/frontend";
import { getCollection } from "../.kamski/content.ts";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export default defineFeed(
  { link: "https://example.com/posts", path: "/posts.xml", title: "mini-i18n" },
  ({ locale }: { locale: Locale }) =>
    getCollection("posts", locale).map((post) => ({
      link: `https://example.com${localizedPath(`/posts/${post.id}`, locale)}`,
      title: `${t(locale, "posts")}: ${post.data.title}`,
    })),
);
