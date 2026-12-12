import { describe, expect, it } from "vitest";
import { getCollection, getEntry, resolveReference } from "../.kamski/content.ts";
import { articlePath, siteUrl, sortedArticles, type Article } from "../data.ts";
import articlesFeed from "../feeds/articles.ts";
import config from "../kamski.config.ts";
import collections from "../kamski.content.ts";

describe("content collections", () => {
  it("declares articles as content and authors as data", () => {
    expect(collections.articles.type).toBe("content");
    expect(collections.articles.dir).toBe("content/articles");
    expect(collections.authors.type).toBe("data");
    expect(collections.authors.dir).toBe("content/authors");
  });

  it("holds at least three articles with unique ids", () => {
    const articles = getCollection("articles");
    expect(articles.length).toBeGreaterThanOrEqual(3);
    expect(new Set(articles.map((article) => article.id)).size).toBe(articles.length);
  });

  it("sorts newest first without mutating the collection order", () => {
    const before = getCollection("articles").map((article) => article.id);
    const sorted = sortedArticles();
    expect(sorted.map((article) => article.data.date)).toEqual(
      sorted
        .map((article) => article.data.date)
        .sort()
        .reverse(),
    );
    expect(sorted[0]?.id).toBe("the-orchard-in-winter");
    expect(getCollection("articles").map((article) => article.id)).toEqual(before);
  });

  it("builds article paths from ids", () => {
    for (const article of getCollection("articles")) {
      expect(articlePath(article)).toBe(`/articles/${article.id}`);
    }
  });

  it("carries validated frontmatter, body, and rendered html on every article", () => {
    for (const article of getCollection("articles")) {
      expect(article.data.title.length).toBeGreaterThan(0);
      expect(article.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(article.data.description.length).toBeGreaterThan(0);
      expect(article.data.topic.length).toBeGreaterThan(0);
      expect(article.body).toContain(`# ${article.data.title}`);
      expect(article.html).toContain(`<h1>${article.data.title}</h1>`);
    }
  });

  it("resolves author references to author entries", () => {
    const riverbank = getEntry("articles", "reading-a-riverbank");
    expect(riverbank?.data.author).toEqual({ collection: "authors", id: "aoi" });
    const author = resolveReference((riverbank as Article).data.author);
    expect(author.data).toEqual({ name: "Aoi", beat: "rivers and hills" });
    expect(getCollection("authors").map((entry) => entry.id)).toEqual(["aoi", "ren"]);
    expect(getEntry("articles", "no-such-article")).toBeUndefined();
  });
});

describe("site config", () => {
  it("declares the site, client navigation, and no cloudflare bindings", () => {
    expect(config.title).toBe("Field Notes");
    expect(config.lang).toBe("en");
    expect(config.site).toBe(siteUrl);
    expect(config.clientNavigation).toBe(true);
    expect(config.cloudflare).toBeUndefined();
    expect(config.openapi).toBeUndefined();
  });
});

describe("articles feed", () => {
  it("declares the RSS feed at /articles.xml", () => {
    expect(articlesFeed.declaration).toEqual({
      description: "Field Notes: slow observations of rivers, hills, wetlands, and orchards.",
      language: "en",
      link: `${siteUrl}/articles`,
      path: "/articles.xml",
      title: "Field Notes",
    });
  });

  it("lists every article newest first without needing a ctx", async () => {
    const items = await articlesFeed.items({ ctx: {} });
    expect(items).toHaveLength(getCollection("articles").length);
    expect(items.map((item) => item.title)).toEqual(
      sortedArticles().map((article) => article.data.title),
    );
    expect(items[0]).toEqual({
      date: "2026-12-10",
      description:
        "Pruning, grafting plans, and what bare branches reveal about the year that just ended.",
      link: `${siteUrl}/articles/the-orchard-in-winter`,
      title: "The orchard in winter",
    });
    for (const item of items) {
      expect(item.link.startsWith(`${siteUrl}/articles/`)).toBe(true);
    }
  });
});
