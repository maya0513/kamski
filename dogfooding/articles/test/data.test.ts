import { describe, expect, it } from "vitest";
import { getCollection, getEntry, resolveReference } from "#kamski/content";
import {
  allTags,
  articleDate,
  articlePage,
  articlePath,
  articlesByAuthor,
  articlesByTag,
  authorNames,
  authorPath,
  authorSummaries,
  PAGE_SIZE,
  relatedArticles,
  searchArticles,
  siteUrl,
  sortedArticles,
  sortedAuthors,
  tagCount,
  tagPath,
  totalPages,
  type Article,
  type Author,
} from "../data.ts";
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
    expect(articles.length).toBe(12);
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
      expect(article.data.tags.length).toBeGreaterThanOrEqual(2);
      for (const tag of article.data.tags) {
        expect(tag).toMatch(/^[a-z][a-z0-9-]*$/u);
      }
      expect(article.body).toContain(`# ${article.data.title}`);
      expect(article.html).toContain(`<h1>${article.data.title}</h1>`);
    }
  });

  it("resolves author references to author entries", () => {
    const riverbank = getEntry("articles", "reading-a-riverbank");
    expect(riverbank?.data.author).toEqual({ collection: "authors", id: "aoi" });
    const author = resolveReference((riverbank as Article).data.author);
    expect(author.data).toEqual({ name: "Aoi", beat: "rivers and hills" });
    expect(getCollection("authors").map((entry) => entry.id)).toEqual([
      "aoi",
      "mei",
      "ren",
      "sora",
    ]);
    expect(getEntry("articles", "no-such-article")).toBeUndefined();
  });
});

describe("site config", () => {
  it("declares the site, swap navigation, and no cloudflare bindings", () => {
    expect(config.title).toBe("Field Notes");
    expect(config.lang).toBe("en");
    expect(config.site).toBe(siteUrl);
    expect(config.swapNavigation).toBe(true);
    expect(config.csp).toEqual({
      directives: { "frame-ancestors": ["'none'"], "img-src": ["'self'", "data:"] },
    });
    expect(config.i18n?.locales).toEqual(["en", "ja"]);
    expect(config.i18n?.defaultLocale).toBe("en");
    expect(config.cloudflare).toBeUndefined();
    expect(config.openapi).toBeUndefined();
  });
});

describe("articles feed", () => {
  it("declares the RSS feed at /articles.xml", () => {
    expect(articlesFeed.declaration).toEqual({
      description: "Field Notes: slow observations of rivers, hills, wetlands, and orchards.",
      link: `${siteUrl}/articles`,
      path: "/articles.xml",
      title: "Field Notes",
    });
  });

  it("lists every article newest first without needing a ctx", async () => {
    const items = await articlesFeed.items({ ctx: {}, locale: "en" });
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

describe("tags, authors, and pagination", () => {
  it("summarizes tags alphabetically with counts that add up", () => {
    const tags = allTags();
    expect(tags.map((summary) => summary.tag)).toEqual(tags.map((summary) => summary.tag).sort());
    expect(tags.find((summary) => summary.tag === "winter")?.count).toBe(3);
    expect(tags.find((summary) => summary.tag === "river")?.count).toBe(2);
    expect(tags.reduce((sum, summary) => sum + summary.count, 0)).toBe(
      sortedArticles().reduce((sum, article) => sum + article.data.tags.length, 0),
    );
    expect(tagPath("winter")).toBe("/tags/winter");
  });

  it("lists articles by tag and by author, newest first", () => {
    expect(articlesByTag("winter").map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
      "night-sky-over-the-marsh",
      "first-frost-on-the-meadow",
    ]);
    expect(articlesByTag("no-such-tag")).toEqual([]);
    expect(articlesByAuthor("sora").map((article) => article.id)).toEqual([
      "tide-pools-at-low-water",
      "mist-over-the-reservoir",
      "salt-marsh-in-september",
    ]);
    expect(articlesByAuthor("nobody")).toEqual([]);
  });

  it("summarizes authors alphabetically with their article counts", () => {
    expect(sortedAuthors().map((author) => author.data.name)).toEqual([
      "Aoi",
      "Mei",
      "Ren",
      "Sora",
    ]);
    const summaries = authorSummaries();
    expect(summaries.map((summary) => summary.count)).toEqual([3, 3, 3, 3]);
    const first = summaries[0];
    if (first === undefined) {
      throw new Error("expected an author summary");
    }
    expect(authorPath(first.author)).toBe("/authors/aoi");
  });

  it("paginates the article list five at a time", () => {
    expect(PAGE_SIZE).toBe(5);
    expect(totalPages()).toBe(3);
    const first = articlePage(1);
    expect(first.page).toBe(1);
    expect(first.totalPages).toBe(3);
    expect(first.articles.map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
      "night-sky-over-the-marsh",
      "walking-the-ridge-line",
      "reading-a-riverbank",
      "first-frost-on-the-meadow",
    ]);
    expect(articlePage(2).articles).toHaveLength(5);
    expect(articlePage(3).articles.map((article) => article.id)).toEqual([
      "swallows-over-the-barn",
      "salt-marsh-in-september",
    ]);
    const paged = [1, 2, 3].flatMap((page) => articlePage(page).articles.map((a) => a.id));
    expect(paged).toEqual(sortedArticles().map((article) => article.id));
  });
});

describe("search and related articles", () => {
  it("ranks declared-field matches and supplements author-name matches", () => {
    expect(searchArticles("river").map((article) => article.id)).toEqual([
      "reading-a-riverbank",
      "gravel-bars-after-the-flood",
      "the-old-hedgerow",
      "walking-the-ridge-line",
    ]);
    expect(searchArticles("WINTER orchard").map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
      "first-frost-on-the-meadow",
      "night-sky-over-the-marsh",
      "walking-the-ridge-line",
    ]);
    expect(searchArticles("sora").map((article) => article.id)).toEqual(
      articlesByAuthor("sora").map((article) => article.id),
    );
    expect(searchArticles("wetlands").map((article) => article.id)).toEqual([
      "night-sky-over-the-marsh",
      "salt-marsh-in-september",
    ]);
    expect(searchArticles("glacier")).toEqual([]);
    expect(searchArticles("")).toEqual([]);
    expect(searchArticles("   ")).toEqual([]);
  });

  it("relates articles that share a tag, newest first, at most three", () => {
    const orchard = getEntry("articles", "the-orchard-in-winter") as Article;
    expect(relatedArticles(orchard).map((article) => article.id)).toEqual([
      "night-sky-over-the-marsh",
      "first-frost-on-the-meadow",
    ]);
    const marsh = getEntry("articles", "salt-marsh-in-september") as Article;
    const related = relatedArticles(marsh);
    expect(related.length).toBeLessThanOrEqual(3);
    expect(related.map((article) => article.id)).not.toContain("salt-marsh-in-september");
    for (const other of related) {
      expect(other.data.tags.some((tag) => marsh.data.tags.includes(tag))).toBe(true);
    }
  });
});

describe("japanese data", () => {
  it("reads the Japanese collection under the same ids", () => {
    const ja = getCollection("articles", "ja");
    expect(ja.map((article) => article.id)).toEqual(
      getCollection("articles", "en").map((article) => article.id),
    );
    expect(getEntry("articles", "the-orchard-in-winter", "ja")?.data.title).toBe("冬の果樹園");
    expect(getEntry("authors", "aoi", "ja")?.data.name).toBe("あおい");
    expect(sortedArticles("ja")[0]?.data.title).toBe("冬の果樹園");
    expect(sortedAuthors("ja").map((author) => author.id)).toHaveLength(4);
    expect(articlePath(sortedArticles("ja")[0] as Article, "ja")).toContain("/ja/articles/");
    expect(tagPath("winter", "ja")).toBe("/ja/tags/winter");
    expect(authorPath(sortedAuthors("ja")[0] as Author, "ja")).toContain("/ja/authors/");
    expect(allTags("ja").find((summary) => summary.tag === "winter")?.count).toBe(3);
    expect(articlesByTag("winter", "ja")).toHaveLength(3);
    expect(articlesByAuthor("mei", "ja")).toHaveLength(3);
    expect(authorSummaries("ja")).toHaveLength(4);
    expect(totalPages("ja")).toBe(3);
    expect(articlePage(2, "ja").articles).toHaveLength(5);
    expect(searchArticles("果樹園", "ja").map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
    ]);
    expect(relatedArticles(sortedArticles("ja")[0] as Article, "ja").length).toBeGreaterThan(0);
    expect(articleDate(sortedArticles("ja")[0] as Article, "ja")).toContain("2026");
    expect(articleDate(sortedArticles()[0] as Article)).toContain("2026");
    expect(authorNames(["Aoi", "Mei", "Ren"])).toBe("Aoi, Mei, and Ren");
    expect(authorNames(["あおい", "めい", "れん"], "ja")).toBe("あおい、めい、れん");
    expect(tagCount(1234)).toBe("1,234");
    expect(tagCount(1234, "ja")).toBe("1,234");
  });

  it("lists Japanese feed items with localized links", async () => {
    const items = await articlesFeed.items({ ctx: {}, locale: "ja" });
    expect(items[0]?.title).toBe("冬の果樹園");
    expect(items[0]?.link).toBe(`${siteUrl}/ja/articles/the-orchard-in-winter`);
  });
});
