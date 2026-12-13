import { defineFeed } from "@kamski-js/frontend";

export default defineFeed(
  {
    description: "stray test posts",
    link: "https://example.com",
    path: "/blog.xml",
    title: "stray blog",
  },
  async () => {
    await Promise.resolve();
    return [{ link: "/posts/first", title: "first post" }];
  },
);
