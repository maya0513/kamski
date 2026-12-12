import {
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
} from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { pageHref } from "../lib/article-list.ts";
import middleware from "../routes/_middleware.ts";
import ArticlesPage, {
  getStaticPaths as pagePaths,
  load as pageLoad,
  meta as pageMeta,
  mode as pageMode,
  title as pageTitle,
} from "../routes/articles/page/[page].tsx";
import AuthorPage, {
  getStaticPaths as authorPaths,
  load as authorLoad,
  meta as authorMeta,
  mode as authorMode,
  title as authorTitle,
} from "../routes/authors/[id].tsx";
import AuthorsIndexPage, {
  load as authorsLoad,
  meta as authorsMeta,
  mode as authorsMode,
  title as authorsTitle,
} from "../routes/authors/index.tsx";
import SearchPage, {
  cache as searchCache,
  load as searchLoad,
  meta as searchMeta,
  mode as searchMode,
  title as searchTitle,
} from "../routes/search.tsx";
import TagPage, {
  getStaticPaths as tagPaths,
  load as tagLoad,
  meta as tagMeta,
  mode as tagMode,
  title as tagTitle,
} from "../routes/tags/[tag].tsx";
import TagsIndexPage, {
  load as tagsLoad,
  meta as tagsMeta,
  mode as tagsMode,
  title as tagsTitle,
} from "../routes/tags/index.tsx";

describe("pagination pages", () => {
  it("enumerates the extra pages as static paths", () => {
    expect(pageMode).toBe("ssg");
    expect(pagePaths()).toEqual([{ params: { page: "2" } }, { params: { page: "3" } }]);
    expect(pageHref(1)).toBe("/articles");
    expect(pageHref(2)).toBe("/articles/page/2");
  });

  it("renders a middle page with both directions of navigation", () => {
    const props = loadProps(pageLoad(loadContext({}, { params: { page: "2" } })));
    expect(props.page).toBe(2);
    expect(props.articles).toHaveLength(5);
    expect(pageTitle(props)).toBe("Articles, page 2 — Field Notes");
    expect(pageMeta(props).description).toContain("page 2 of 3");
    const html = renderToString(<ArticlesPage {...props} />);
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain('href="/articles"');
    expect(html).toContain("Newer articles");
    expect(html).toContain('href="/articles/page/3"');
    expect(html).toContain("Older articles");
    expect(html).toContain("Tide pools at low water");
  });

  it("renders the last page without a link to older articles", () => {
    const props = loadProps(pageLoad(loadContext({}, { params: { page: "3" } })));
    expect(props.articles).toHaveLength(2);
    const html = renderToString(<ArticlesPage {...props} />);
    expect(html).toContain("Page 3 of 3");
    expect(html).toContain('href="/articles/page/2"');
    expect(html).not.toContain("Older articles");
    expect(html).toContain("Salt marsh in September");
  });

  it("answers notFound for page numbers outside the archive", () => {
    for (const page of ["1", "4", "0", "two", "-1", "2.5"]) {
      expect(isNotFoundResult(pageLoad(loadContext({}, { params: { page } })))).toBe(true);
    }
    expect(isNotFoundResult(pageLoad(loadContext({})))).toBe(true);
  });
});

describe("tag pages", () => {
  it("lists every tag with its count", () => {
    expect(tagsMode).toBe("ssg");
    expect(tagsTitle).toBe("Tags — Field Notes");
    expect(tagsMeta.description).toContain("tag");
    const props = tagsLoad();
    expect(props.tags.find((summary) => summary.tag === "winter")?.count).toBe(3);
    const html = renderToString(<TagsIndexPage {...props} />);
    expect(html).toContain("<h1>Tags</h1>");
    expect(html).toContain('href="/tags/winter"');
    expect(html).toContain("3 articles");
    expect(html).toContain("1 article");
  });

  it("renders the articles carrying a tag", () => {
    expect(tagMode).toBe("ssg");
    expect(tagPaths().map((path) => path.params.tag)).toContain("winter");
    const props = loadProps(tagLoad(loadContext({}, { params: { tag: "winter" } })));
    expect(props.articles).toHaveLength(3);
    expect(tagTitle(props)).toBe("#winter — Field Notes");
    expect(tagMeta(props).description).toContain("winter");
    const html = renderToString(<TagPage {...props} />);
    expect(html).toContain("<h1>#winter</h1>");
    expect(html).toContain("3 articles with this tag");
    expect(html).toContain("First frost on the meadow");
    const single = loadProps(tagLoad(loadContext({}, { params: { tag: "orchard" } })));
    expect(renderToString(<TagPage {...single} />)).toContain("1 article with this tag");
  });

  it("answers notFound for an unknown tag", () => {
    expect(isNotFoundResult(tagLoad(loadContext({}, { params: { tag: "volcano" } })))).toBe(true);
    expect(isNotFoundResult(tagLoad(loadContext({})))).toBe(true);
  });
});

describe("author pages", () => {
  it("lists every author with a beat and a count", () => {
    expect(authorsMode).toBe("ssg");
    expect(authorsTitle).toBe("Authors — Field Notes");
    expect(authorsMeta.description).toContain("authors");
    const props = authorsLoad();
    expect(props.authors.map((summary) => summary.author.id)).toEqual([
      "aoi",
      "mei",
      "ren",
      "sora",
    ]);
    const html = renderToString(<AuthorsIndexPage {...props} />);
    expect(html).toContain("<h1>Authors</h1>");
    expect(html).toContain('href="/authors/sora"');
    expect(html).toContain("coasts, tides, and still water");
    expect(html).toContain("3 articles");
  });

  it("renders one author and their articles", () => {
    expect(authorMode).toBe("ssg");
    expect(authorPaths()).toEqual([
      { params: { id: "aoi" } },
      { params: { id: "mei" } },
      { params: { id: "ren" } },
      { params: { id: "sora" } },
    ]);
    const props = loadProps(authorLoad(loadContext({}, { params: { id: "mei" } })));
    expect(props.articles).toHaveLength(3);
    expect(authorTitle(props)).toBe("Mei — Field Notes");
    expect(authorMeta(props).description).toContain("Mei");
    const html = renderToString(<AuthorPage {...props} />);
    expect(html).toContain("<h1>Mei</h1>");
    expect(html).toContain("3 articles so far");
    expect(html).toContain("Counting rings in a fallen oak");
  });

  it("answers notFound for an unknown author", () => {
    expect(isNotFoundResult(authorLoad(loadContext({}, { params: { id: "nobody" } })))).toBe(true);
    expect(isNotFoundResult(authorLoad(loadContext({})))).toBe(true);
  });
});

describe("search page", () => {
  it("is an SSR page cached per query and language", () => {
    expect(searchMode).toBe("ssr");
    expect(searchTitle).toBe("Search — Field Notes");
    expect(searchMeta.description).toContain("Search");
    expect(searchCache).toEqual({
      tags: ["article-search"],
      ttlSeconds: 300,
      varyHeaders: ["accept-language"],
      varyQuery: ["q"],
    });
  });

  it("searches from the query string", () => {
    const request = new Request("http://localhost/search?q=river");
    const props = loadProps(searchLoad(loadContext({}, { request })));
    expect(props.query).toBe("river");
    expect(props.japanese).toBe(false);
    expect(props.results.map((article) => article.id)).toEqual([
      "reading-a-riverbank",
      "gravel-bars-after-the-flood",
    ]);
    const html = renderToString(<SearchPage {...props} />);
    expect(html).toContain("<h1>Search</h1>");
    expect(html).toContain("2 articles match");
    expect(html).toContain("Reading a riverbank");
  });

  it("answers in Japanese when the reader asks for it", () => {
    const request = new Request("http://localhost/search?q=orchard", {
      headers: { "accept-language": "ja-JP,ja;q=0.9" },
    });
    const props = loadProps(searchLoad(loadContext({}, { request })));
    expect(props.japanese).toBe(true);
    const html = renderToString(<SearchPage {...props} />);
    expect(html).toContain("検索結果");
    expect(html).toContain("1 article matches");
  });

  it("prompts without a query and reports an empty result set", () => {
    const bare = loadProps(
      searchLoad(loadContext({}, { request: new Request("http://localhost/search") })),
    );
    expect(bare.query).toBe("");
    expect(bare.results).toEqual([]);
    expect(renderToString(<SearchPage {...bare} />)).toContain("Search by word");
    const empty = loadProps(
      searchLoad(loadContext({}, { request: new Request("http://localhost/search?q=volcano") })),
    );
    expect(renderToString(<SearchPage {...empty} />)).toContain("0 articles match");
  });

  it("redirects a padded query to its canonical form", () => {
    const result = searchLoad(
      loadContext({}, { request: new Request("http://localhost/search?q=%20river%20") }),
    );
    expect(isRedirectResult(result)).toBe(true);
    if (!isRedirectResult(result)) {
      throw new Error("expected a redirect");
    }
    expect(result.url).toBe("/search?q=river");
    expect(result.status).toBe(302);
  });
});

describe("middleware", () => {
  it("redirects the legacy paths", async () => {
    const next = async () => {
      throw new Error("next must not be called");
    };
    const home = await middleware(new Request("http://localhost/home"), next);
    expect(home.status).toBe(301);
    expect(home.headers.get("location")).toBe("/");
    const feed = await middleware(new Request("http://localhost/feed"), next);
    expect(feed.status).toBe(301);
    expect(feed.headers.get("location")).toBe("/articles.xml");
  });

  it("stamps the journal header on ordinary responses", async () => {
    const response = await middleware(
      new Request("http://localhost/articles"),
      async () => new Response("ok"),
    );
    expect(response.headers.get("x-field-notes")).toBe("dogfooding");
    expect(await response.text()).toBe("ok");
  });
});
