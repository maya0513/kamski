import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../kamski.config.ts";
import { articlePath, articles, siteUrl, sortedArticles } from "../data.ts";
import articlesFeed from "../feeds/articles.ts";

describe("article data", () => {
  it("holds at least three articles with unique slugs", () => {
    expect(articles.length).toBeGreaterThanOrEqual(3);
    expect(new Set(articles.map((article) => article.slug)).size).toBe(articles.length);
  });

  it("sorts newest first without mutating the source order", () => {
    const before = articles.map((article) => article.slug);
    const sorted = sortedArticles();
    expect(sorted.map((article) => article.date)).toEqual(
      sorted
        .map((article) => article.date)
        .sort()
        .reverse(),
    );
    expect(sorted[0]?.slug).toBe("the-orchard-in-winter");
    expect(articles.map((article) => article.slug)).toEqual(before);
  });

  it("builds article paths from slugs", () => {
    for (const article of articles) {
      expect(articlePath(article)).toBe(`/articles/${article.slug}`);
    }
  });

  it("keeps a Markdown page in step with every article record", () => {
    for (const article of articles) {
      const source = readFileSync(
        new URL(`../routes/articles/${article.slug}.md`, import.meta.url),
        "utf8",
      );
      expect(source).toContain(`title: "${article.title} — Field Notes"`);
      expect(source).toContain(`date: "${article.date}"`);
      expect(source).toContain(`description: "${article.description}"`);
      expect(source).toContain(`mode: "ssg"`);
      expect(source).toContain(`# ${article.title}`);
    }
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
    expect(items).toHaveLength(articles.length);
    expect(items.map((item) => item.title)).toEqual(
      sortedArticles().map((article) => article.title),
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
