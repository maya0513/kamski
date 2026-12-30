import {
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
} from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { pageHref } from "../components/ArticleList.tsx";
import middleware from "../routes/_middleware.ts";
import ArticlesPage, { page as pageDeclaration14 } from "../routes/articles/page/[page].tsx";
const pagePaths = pageDeclaration14.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const pageLoad = pageDeclaration14.load as NonNullable<typeof pageDeclaration14.load>;
const pageMeta = pageDeclaration14.meta as (...args: any[]) => any;
const pageRender = pageDeclaration14.render as NonNullable<typeof pageDeclaration14.render>;
const pageTitle = pageDeclaration14.title as (...args: any[]) => any;
import AuthorPage, { page as pageDeclaration15 } from "../routes/authors/[id].tsx";
const authorPaths = pageDeclaration15.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const authorLoad = pageDeclaration15.load as NonNullable<typeof pageDeclaration15.load>;
const authorMeta = pageDeclaration15.meta as (...args: any[]) => any;
const authorRender = pageDeclaration15.render as NonNullable<typeof pageDeclaration15.render>;
const authorTitle = pageDeclaration15.title as (...args: any[]) => any;
import AuthorsIndexPage, { page as pageDeclaration16 } from "../routes/authors/index.tsx";
const authorsLoad = pageDeclaration16.load as NonNullable<typeof pageDeclaration16.load>;
const authorsMeta = pageDeclaration16.meta as (...args: any[]) => any;
const authorsRender = pageDeclaration16.render as NonNullable<typeof pageDeclaration16.render>;
const authorsTitle = pageDeclaration16.title as (...args: any[]) => any;
import SearchPage, { page as pageDeclaration17 } from "../routes/search.tsx";
const searchCache = pageDeclaration17.cache as NonNullable<typeof pageDeclaration17.cache>;
const searchLoad = pageDeclaration17.load as NonNullable<typeof pageDeclaration17.load>;
const searchMeta = pageDeclaration17.meta as (...args: any[]) => any;
const searchRender = pageDeclaration17.render as NonNullable<typeof pageDeclaration17.render>;
const searchTitle = pageDeclaration17.title as (...args: any[]) => any;
import TagPage, { page as pageDeclaration18 } from "../routes/tags/[tag].tsx";
const tagPaths = pageDeclaration18.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const tagLoad = pageDeclaration18.load as NonNullable<typeof pageDeclaration18.load>;
const tagMeta = pageDeclaration18.meta as (...args: any[]) => any;
const tagRender = pageDeclaration18.render as NonNullable<typeof pageDeclaration18.render>;
const tagTitle = pageDeclaration18.title as (...args: any[]) => any;
import TagsIndexPage, { page as pageDeclaration19 } from "../routes/tags/index.tsx";
const tagsLoad = pageDeclaration19.load as NonNullable<typeof pageDeclaration19.load>;
const tagsMeta = pageDeclaration19.meta as (...args: any[]) => any;
const tagsRender = pageDeclaration19.render as NonNullable<typeof pageDeclaration19.render>;
const tagsTitle = pageDeclaration19.title as (...args: any[]) => any;

describe("pagination pages", () => {
  it("enumerates the extra pages as static paths", () => {
    expect(pageRender).toBe("static");
    expect(pagePaths({ ctx: {}, locale: "en" })).toEqual([
      { params: { page: "2" } },
      { params: { page: "3" } },
    ]);
    expect(pageHref(1)).toBe("/articles");
    expect(pageHref(2)).toBe("/articles/page/2");
  });

  it("renders a middle page with both directions of navigation", () => {
    const props = loadProps(
      pageLoad(loadContext({}, { locale: "en" as const, params: { page: 2 } })),
    );
    expect(props.page).toBe(2);
    expect(props.articles).toHaveLength(5);
    expect(pageTitle(props)).toBe("Articles, page 2 — Field Notes");
    expect(pageMeta(props).description).toContain("page 2 of 3");
    const html = renderToString(
      <ArticlesPage {...props} params={{ page: 2 }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain('href="/articles"');
    expect(html).toContain("Newer articles");
    expect(html).toContain('href="/articles/page/3"');
    expect(html).toContain("Older articles");
    expect(html).toContain("Tide pools at low water");
  });

  it("renders the last page without a link to older articles", () => {
    const props = loadProps(
      pageLoad(loadContext({}, { locale: "en" as const, params: { page: 3 } })),
    );
    expect(props.articles).toHaveLength(2);
    const html = renderToString(
      <ArticlesPage {...props} params={{ page: 2 }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Page 3 of 3");
    expect(html).toContain('href="/articles/page/2"');
    expect(html).not.toContain("Older articles");
    expect(html).toContain("Salt marsh in September");
  });

  it("answers notFound for page numbers outside the archive", () => {
    expect(
      isNotFoundResult(pageLoad(loadContext({}, { locale: "en" as const, params: { page: 4 } }))),
    ).toBe(true);
  });
});

describe("tag pages", () => {
  it("lists every tag with its count", () => {
    expect(tagsRender).toBe("static");
    const props = tagsLoad(loadContext({}, { locale: "en" as const }));
    expect(tagsTitle(props)).toBe("Tags — Field Notes");
    expect(tagsMeta(props).description).toContain("tag");
    expect(props.tags.find((summary) => summary.tag === "winter")?.count).toBe(3);
    const html = renderToString(
      <TagsIndexPage {...props} params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>Tags</h1>");
    expect(html).toContain('href="/tags/winter"');
    expect(html).toContain("3 articles");
    expect(html).toContain("1 article");
  });

  it("renders the articles carrying a tag", () => {
    expect(tagRender).toBe("static");
    expect(tagPaths({ ctx: {}, locale: "en" }).map((path) => path.params.tag)).toContain("winter");
    const props = loadProps(
      tagLoad(loadContext({}, { locale: "en" as const, params: { tag: "winter" } })),
    );
    expect(props.articles).toHaveLength(3);
    expect(tagTitle(props)).toBe("#winter — Field Notes");
    expect(tagMeta(props).description).toContain("winter");
    const html = renderToString(
      <TagPage {...props} params={{ tag: "river" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>#winter</h1>");
    expect(html).toContain("3 articles with this tag");
    expect(html).toContain("First frost on the meadow");
    const single = loadProps(
      tagLoad(loadContext({}, { locale: "en" as const, params: { tag: "orchard" } })),
    );
    expect(
      renderToString(
        <TagPage {...single} params={{ tag: "river" }} pathname="/" searchParams={{}} />,
      ),
    ).toContain("1 article with this tag");
  });

  it("answers notFound for an unknown tag", () => {
    expect(
      isNotFoundResult(
        tagLoad(loadContext({}, { locale: "en" as const, params: { tag: "volcano" } })),
      ),
    ).toBe(true);
    expect(isNotFoundResult(tagLoad(loadContext({}, { locale: "en" as const })))).toBe(true);
  });
});

describe("author pages", () => {
  it("lists every author with a beat and a count", () => {
    expect(authorsRender).toBe("static");
    const props = authorsLoad(loadContext({}, { locale: "en" as const }));
    expect(authorsTitle(props)).toBe("Authors — Field Notes");
    expect(authorsMeta(props).description).toContain("authors");
    expect(props.authors.map((summary) => summary.author.id)).toEqual([
      "aoi",
      "mei",
      "ren",
      "sora",
    ]);
    const html = renderToString(
      <AuthorsIndexPage {...props} params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>Authors</h1>");
    expect(html).toContain('href="/authors/sora"');
    expect(html).toContain("coasts, tides, and still water");
    expect(html).toContain("3 articles");
  });

  it("renders one author and their articles", () => {
    expect(authorRender).toBe("static");
    expect(authorPaths({ ctx: {}, locale: "en" })).toEqual([
      { params: { id: "aoi" } },
      { params: { id: "mei" } },
      { params: { id: "ren" } },
      { params: { id: "sora" } },
    ]);
    const props = loadProps(
      authorLoad(loadContext({}, { locale: "en" as const, params: { id: "mei" } })),
    );
    expect(props.articles).toHaveLength(3);
    expect(authorTitle(props)).toBe("Mei — Field Notes");
    expect(authorMeta(props).description).toContain("Mei");
    const html = renderToString(
      <AuthorPage {...props} params={{ id: "author-1" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>Mei</h1>");
    expect(html).toContain("3 articles so far");
    expect(html).toContain("Counting rings in a fallen oak");
  });

  it("answers notFound for an unknown author", () => {
    expect(
      isNotFoundResult(
        authorLoad(loadContext({}, { locale: "en" as const, params: { id: "nobody" } })),
      ),
    ).toBe(true);
    expect(isNotFoundResult(authorLoad(loadContext({}, { locale: "en" as const })))).toBe(true);
  });
});

describe("search page", () => {
  it("is an SSR page cached per query and language", () => {
    expect(searchRender).toBe("server");
    const props = loadProps(
      searchLoad(loadContext({}, { locale: "en" as const, searchParams: {} })),
    );
    expect(searchTitle(props)).toBe("Search — Field Notes");
    expect(searchMeta(props).description).toContain("Search");
    expect(searchCache).toEqual({
      tags: [expect.objectContaining({ template: "article-search" })],
      ttlSeconds: 300,
      varyHeaders: ["accept-language"],
      varyQuery: ["q"],
    });
  });

  it("searches from the query string", () => {
    const props = loadProps(
      searchLoad(loadContext({}, { locale: "en" as const, searchParams: { q: "river" } })),
    );
    expect(props.query).toBe("river");
    expect(props.locale).toBe("en");
    expect(props.results.map((article) => article.id)).toEqual([
      "reading-a-riverbank",
      "gravel-bars-after-the-flood",
      "the-old-hedgerow",
      "walking-the-ridge-line",
    ]);
    const html = renderToString(
      <SearchPage {...props} params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>Search</h1>");
    expect(html).toContain("4 articles match");
    expect(html).toContain("Reading a riverbank");
  });

  it("answers in Japanese under the Japanese URL prefix", () => {
    const props = loadProps(
      searchLoad(loadContext({}, { locale: "ja" as const, searchParams: { q: "果樹園" } })),
    );
    expect(props.locale).toBe("ja");
    const html = renderToString(
      <SearchPage {...props} params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("<h1>検索</h1>");
    expect(html).toContain("1 件の記事が一致します");
    expect(html).toContain("冬の果樹園");
    const padded = searchLoad(
      loadContext(
        {},
        {
          locale: "ja" as const,
          searchParams: { q: " 川 " },
        },
      ),
    );
    expect(isRedirectResult(padded)).toBe(true);
    if (!isRedirectResult(padded)) {
      throw new Error("expected a redirect");
    }
    expect(padded.url).toBe("/ja/search?q=%E5%B7%9D");
  });

  it("prompts without a query and reports an empty result set", () => {
    const bare = loadProps(
      searchLoad(loadContext({}, { locale: "en" as const, searchParams: {} })),
    );
    expect(bare.query).toBe("");
    expect(bare.results).toEqual([]);
    expect(
      renderToString(<SearchPage {...bare} params={{}} pathname="/" searchParams={{}} />),
    ).toContain("Search by word");
    const empty = loadProps(
      searchLoad(loadContext({}, { locale: "en" as const, searchParams: { q: "glacier" } })),
    );
    expect(
      renderToString(<SearchPage {...empty} params={{}} pathname="/" searchParams={{}} />),
    ).toContain("0 articles match");
  });

  it("redirects a padded query to its canonical form", () => {
    const result = searchLoad(
      loadContext({}, { locale: "en" as const, searchParams: { q: " river " } }),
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

describe("japanese browse pages", () => {
  it("renders pagination, tags, and authors in Japanese", () => {
    expect(pagePaths({ ctx: {}, locale: "ja" })).toEqual([
      { params: { page: "2" } },
      { params: { page: "3" } },
    ]);
    expect(pageHref(1, "ja")).toBe("/ja/articles");
    expect(pageHref(2, "ja")).toBe("/ja/articles/page/2");
    const page = loadProps(
      pageLoad(loadContext({}, { locale: "ja" as const, params: { page: 2 } })),
    );
    expect(pageTitle(page)).toContain("2 ページ目");
    expect(pageMeta(page).description).toContain("2 ページ目");
    expect(
      renderToString(
        <ArticlesPage {...page} params={{ page: 2 }} pathname="/" searchParams={{}} />,
      ),
    ).toContain("古い記事");
    const tags = tagsLoad(loadContext({}, { locale: "ja" as const }));
    expect(tagsTitle(tags)).toContain("タグ");
    expect(tagsMeta(tags).description).toContain("タグ");
    expect(
      renderToString(<TagsIndexPage {...tags} params={{}} pathname="/" searchParams={{}} />),
    ).toContain("3 件の記事");
    expect(tagPaths({ ctx: {}, locale: "ja" }).map((path) => path.params.tag)).toContain("winter");
    const tag = loadProps(
      tagLoad(loadContext({}, { locale: "ja" as const, params: { tag: "winter" } })),
    );
    expect(tagMeta(tag).description).toContain("winter");
    expect(
      renderToString(<TagPage {...tag} params={{ tag: "river" }} pathname="/" searchParams={{}} />),
    ).toContain("このタグの記事は 3 件");
    const authors = authorsLoad(loadContext({}, { locale: "ja" as const }));
    expect(authorsTitle(authors)).toContain("著者");
    expect(authorsMeta(authors).description).toContain("著者");
    expect(
      renderToString(<AuthorsIndexPage {...authors} params={{}} pathname="/" searchParams={{}} />),
    ).toContain("海岸、潮、静かな水");
    expect(authorPaths({ ctx: {}, locale: "ja" })).toHaveLength(4);
    const author = loadProps(
      authorLoad(loadContext({}, { locale: "ja" as const, params: { id: "mei" } })),
    );
    expect(
      renderToString(
        <AuthorPage {...author} params={{ id: "author-1" }} pathname="/" searchParams={{}} />,
      ),
    ).toContain("倒れたオークの年輪を数える");
  });
});
