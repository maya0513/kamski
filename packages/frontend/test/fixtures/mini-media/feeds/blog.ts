import { defineFeed } from "@kamski-js/frontend";

export default defineFeed(
  {
    description: "mini media posts",
    language: "en",
    link: "https://media.example.com",
    path: "/blog.xml",
    title: "mini media blog",
  },
  async () => {
    await Promise.resolve();
    return [
      {
        date: new Date("2026-01-02T03:04:05Z"),
        link: "/posts/first",
        title: "first post",
      },
      {
        guid: "urn:mini-media:2",
        link: "https://elsewhere.example.com/x",
        title: "second & <post>",
      },
    ];
  },
);
