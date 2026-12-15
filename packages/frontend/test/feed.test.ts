import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  assertFeedDefinition,
  defineFeed,
  renderFeed,
  renderFeedXml,
  type FeedContext,
  type FeedDeclaration,
  type FeedDefinition,
} from "../src/feed.ts";
import { validateI18nConfig } from "@kamski-js/i18n";

const declaration: FeedDeclaration = {
  description: "posts about kamski",
  language: "ja",
  link: "https://example.com",
  path: "/blog.xml",
  title: "example blog",
};

const emptyItems = (): [] => [];

async function asyncEmptyItems(): Promise<[]> {
  await Promise.resolve();
  return [];
}

interface FeedAppCtx {
  blogTitle: string;
}

describe("feed ctx typing", () => {
  it("delivers ctx under the type given by the type argument", async () => {
    const definition = defineFeed<FeedAppCtx>(declaration, async ({ ctx }) => {
      await Promise.resolve();
      return [{ link: "/hello", title: ctx.blogTitle }];
    });
    expectTypeOf(definition).toEqualTypeOf<FeedDefinition<FeedAppCtx>>();
    const items = await definition.items({ ctx: { blogTitle: "typed blog" }, locale: "en" });
    expect(items).toEqual([{ link: "/hello", title: "typed blog" }]);
    const rendered = await renderFeed(assertFeedDefinition(definition, "blog.ts"), {
      ctx: { blogTitle: "typed blog" },
      locale: "en",
    });
    expect(rendered.xml).toContain("typed blog");
  });

  it("infers the ctx type from an annotated items parameter", async () => {
    const definition = defineFeed(declaration, async ({ ctx }: FeedContext<FeedAppCtx>) => {
      await Promise.resolve();
      return [{ link: "/x", title: ctx.blogTitle }];
    });
    const items = await definition.items({ ctx: { blogTitle: "inferred" }, locale: "en" });
    expect(items).toEqual([{ link: "/x", title: "inferred" }]);
  });

  it("keeps the untyped form as ctx: unknown", () => {
    expectTypeOf<FeedContext["ctx"]>().toEqualTypeOf<unknown>();
  });
});

describe("feed declaration", () => {
  it("returns the declaration and the items function as a pair", async () => {
    const definition = defineFeed(declaration, asyncEmptyItems);
    expect(definition.declaration).toBe(declaration);
    await expect(definition.items({ ctx: null, locale: "en" })).resolves.toEqual([]);
  });

  it("rejects paths that are not absolute .xml paths", () => {
    expect(() => defineFeed({ ...declaration, path: "blog.xml" }, emptyItems)).toThrow(
      "feed path must be an absolute path ending in .xml: blog.xml",
    );
    expect(() => defineFeed({ ...declaration, path: "/blog" }, emptyItems)).toThrow(
      "feed path must be an absolute path ending in .xml: /blog",
    );
    expect(() => defineFeed({ ...declaration, path: "/../blog.xml" }, emptyItems)).toThrow(
      'feed path must not contain ".." or backslashes: /../blog.xml',
    );
  });

  it("rejects an empty title and non-absolute or non-http(s) links", () => {
    expect(() => defineFeed({ ...declaration, title: "" }, emptyItems)).toThrow(
      "feed title must not be empty",
    );
    expect(() => defineFeed({ ...declaration, link: "/relative" }, emptyItems)).toThrow(
      'feed link must be an absolute URL such as "https://example.com/feed"',
    );
    expect(() => defineFeed({ ...declaration, link: "ftp://example.com" }, emptyItems)).toThrow(
      'feed link must be an http(s) URL such as "https://example.com/feed"',
    );
  });

  it("accepts both http and https links", () => {
    expect(() =>
      defineFeed({ ...declaration, link: "http://example.com" }, emptyItems),
    ).not.toThrow();
    expect(() =>
      defineFeed({ ...declaration, link: "https://example.com" }, emptyItems),
    ).not.toThrow();
  });
});

describe("renderFeedXml", () => {
  it("renders the channel and items as RSS 2.0", () => {
    const xml = renderFeedXml(declaration, [
      {
        date: new Date("2026-01-02T03:04:05Z"),
        description: "the first post",
        link: "/posts/first",
        title: "first",
      },
      {
        date: "2026-02-03T04:05:06Z",
        guid: "urn:example:2",
        link: "https://elsewhere.example.com/x",
        title: "second & <third>",
      },
      { link: "/posts/third", title: "third" },
    ]);
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0">',
        "  <channel>",
        "    <title>example blog</title>",
        "    <link>https://example.com</link>",
        "    <description>posts about kamski</description>",
        "    <language>ja</language>",
        "    <item>",
        "      <title>first</title>",
        "      <link>https://example.com/posts/first</link>",
        '      <guid isPermaLink="true">https://example.com/posts/first</guid>',
        "      <description>the first post</description>",
        "      <pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate>",
        "    </item>",
        "    <item>",
        "      <title>second &amp; &lt;third&gt;</title>",
        "      <link>https://elsewhere.example.com/x</link>",
        '      <guid isPermaLink="false">urn:example:2</guid>',
        "      <pubDate>Tue, 03 Feb 2026 04:05:06 GMT</pubDate>",
        "    </item>",
        "    <item>",
        "      <title>third</title>",
        "      <link>https://example.com/posts/third</link>",
        '      <guid isPermaLink="true">https://example.com/posts/third</guid>',
        "    </item>",
        "  </channel>",
        "</rss>",
        "",
      ].join("\n"),
    );
  });

  it("renders an empty description and no language when they are omitted", () => {
    const xml = renderFeedXml(
      { link: "https://example.com", path: "/feed.xml", title: "bare" },
      [],
    );
    expect(xml).toContain("<description></description>");
    expect(xml).not.toContain("<language>");
    expect(xml).not.toContain("<item>");
  });

  it("rejects an item date that does not parse", () => {
    expect(() =>
      renderFeedXml(declaration, [{ date: "not a date", link: "/x", title: "x" }]),
    ).toThrow('feed item "x" date must be a valid date');
  });

  it("escapes double quotes in titles", () => {
    const xml = renderFeedXml(declaration, [{ link: "/x", title: 'a "quoted" title' }]);
    expect(xml).toContain("<title>a &quot;quoted&quot; title</title>");
    expect(xml).not.toContain('"quoted"');
  });
});

describe("renderFeed", () => {
  it("runs the items function with the shared ctx and returns path and xml", async () => {
    const definition = defineFeed(declaration, async ({ ctx }) => {
      await Promise.resolve();
      return [{ link: "/a", title: `ctx:${String(ctx)}` }];
    });
    const output = await renderFeed(definition, { ctx: "shared", locale: "en" });
    expect(output.path).toBe("/blog.xml");
    expect(output.xml).toContain("<title>ctx:shared</title>");
  });

  it("rejects an items result that is not an array", async () => {
    const definition = {
      declaration,
      items: async (): Promise<never> => {
        await Promise.resolve();
        return "nope" as never;
      },
    };
    await expect(renderFeed(definition, { ctx: null, locale: "en" })).rejects.toThrow(
      "feed items for /blog.xml must return an array",
    );
  });
});

describe("assertFeedDefinition", () => {
  it("accepts the result of defineFeed()", () => {
    const definition = defineFeed(declaration, () => []);
    expect(assertFeedDefinition(definition, "blog.ts")).toEqual(definition);
  });

  it("accepts optional declaration fields left undefined", () => {
    const value = {
      declaration: { link: "https://example.com", path: "/f.xml", title: "t" },
      items: () => [],
    };
    expect(assertFeedDefinition(value, "f.ts")).toEqual(value);
  });

  it("accepts optional declaration fields present but explicitly undefined", () => {
    const value = {
      declaration: {
        description: undefined,
        language: undefined,
        link: "https://example.com",
        path: "/f.xml",
        title: "t",
      },
      items: () => [],
    };
    expect(assertFeedDefinition(value, "f.ts")).toEqual(value);
  });

  it("validates hand-written definitions through defineFeed()", () => {
    const items = emptyItems;
    expect(() =>
      assertFeedDefinition(
        { declaration: { ...declaration, path: "/../evil.xml" }, items },
        "evil.ts",
      ),
    ).toThrow('feed path must not contain ".." or backslashes: /../evil.xml');
    expect(() =>
      assertFeedDefinition(
        { declaration: { ...declaration, path: "relative.xml" }, items },
        "r.ts",
      ),
    ).toThrow("feed path must be an absolute path ending in .xml: relative.xml");
    expect(() =>
      assertFeedDefinition({ declaration: { ...declaration, title: "" }, items }, "t.ts"),
    ).toThrow("feed title must not be empty");
    expect(() =>
      assertFeedDefinition({ declaration: { ...declaration, link: "/relative" }, items }, "l.ts"),
    ).toThrow("feed link must be an absolute URL");
  });

  it("rejects values that are not feed definitions", () => {
    const items = emptyItems;
    const bad: unknown[] = [
      null,
      "feed",
      {},
      { items },
      { declaration },
      { declaration, items: "not a function" },
      { declaration: null, items },
      { declaration: "x", items },
      { declaration: { title: "t", link: "https://example.com" }, items },
      { declaration: { path: 1, title: "t", link: "https://example.com" }, items },
      { declaration: { path: "/f.xml", link: "https://example.com" }, items },
      { declaration: { path: "/f.xml", title: 2, link: "https://example.com" }, items },
      { declaration: { path: "/f.xml", title: "t" }, items },
      { declaration: { path: "/f.xml", title: "t", link: 3 }, items },
      {
        declaration: { description: 4, link: "https://example.com", path: "/f.xml", title: "t" },
        items,
      },
      {
        declaration: { language: 5, link: "https://example.com", path: "/f.xml", title: "t" },
        items,
      },
    ];
    for (const value of bad) {
      expect(() => assertFeedDefinition(value, "bad.ts")).toThrow(
        "feed file bad.ts must default-export the result of defineFeed()",
      );
    }
  });
});

describe("renderFeed with i18n", () => {
  it("localizes the path, link, and language per locale", async () => {
    const definition = assertFeedDefinition(
      defineFeed(
        { ...declaration, link: "https://example.com/blog", path: "/blog.xml" },
        ({ locale }) => [{ link: `https://example.com/${locale}/hello`, title: locale }],
      ),
      "blog.ts",
    );
    const i18n = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    const ja = await renderFeed(definition, { ctx: null, locale: "ja" }, i18n);
    expect(ja.path).toBe("/ja/blog.xml");
    expect(ja.xml).toContain("<language>ja</language>");
    expect(ja.xml).toContain("<link>https://example.com/ja/blog</link>");
    const en = await renderFeed(definition, { ctx: null, locale: "en" }, i18n);
    expect(en.path).toBe("/blog.xml");
    expect(en.xml).toContain("<language>en</language>");
  });
});
