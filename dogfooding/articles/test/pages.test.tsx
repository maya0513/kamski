import { isNotFoundResult, loadContext, loadProps } from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { imageManifest } from "#kamski/images";

function renderPage(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(
    <ImageContext.Provider value={imageManifest}>{node}</ImageContext.Provider>,
  );
}
import { describe, expect, it } from "vitest";
import { getCollection } from "#kamski/content";
import NotFoundPage, { page as pageDeclaration20 } from "../routes/_404.tsx";
import ErrorPage, { page as pageDeclaration21 } from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, { page as pageDeclaration22 } from "../routes/index.tsx";
import ArticlesIndexPage, { page as pageDeclaration23 } from "../routes/articles/index.tsx";
import ArticlePage, { page as pageDeclaration24 } from "../routes/articles/[slug].tsx";

const notFoundTitle = pageDeclaration20.title as (...args: any[]) => any;
const errorTitle = pageDeclaration21.title as (...args: any[]) => any;
const homeLoad = pageDeclaration22.load as NonNullable<typeof pageDeclaration22.load>;
const homeMeta = pageDeclaration22.meta as (...args: any[]) => any;
const homeRender = pageDeclaration22.render as NonNullable<typeof pageDeclaration22.render>;
const homeTitle = pageDeclaration22.title as (...args: any[]) => any;
const articlesLoad = pageDeclaration23.load as NonNullable<typeof pageDeclaration23.load>;
const articlesMeta = pageDeclaration23.meta as (...args: any[]) => any;
const articlesRender = pageDeclaration23.render as NonNullable<typeof pageDeclaration23.render>;
const articlesTitle = pageDeclaration23.title as (...args: any[]) => any;
const articlePaths = pageDeclaration24.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const articleLoad = pageDeclaration24.load as NonNullable<typeof pageDeclaration24.load>;
const articleMeta = pageDeclaration24.meta as (...args: any[]) => any;
const articleRender = pageDeclaration24.render as NonNullable<typeof pageDeclaration24.render>;
const articleTitle = pageDeclaration24.title as (...args: any[]) => any;
const articles = getCollection("articles");

describe("home page", () => {
  it("is a static page with title and description", () => {
    expect(homeRender).toBe("static");
    expect(homeTitle(homeLoad(loadContext({}, { locale: "en" as const })))).toBe("Field Notes");
    expect(homeMeta(homeLoad(loadContext({}, { locale: "en" as const }))).description).toContain(
      "slow observations",
    );
  });

  it("loads the three latest articles and the total without a ctx", () => {
    const props = homeLoad(loadContext({}, { locale: "en" as const }));
    expect(props.total).toBe(articles.length);
    expect(props.articles.map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
      "night-sky-over-the-marsh",
      "walking-the-ridge-line",
    ]);
  });

  it("renders the introduction, images, and latest articles", () => {
    const html = renderPage(
      <HomePage
        {...homeLoad(loadContext({}, { locale: "en" as const }))}
        params={{}}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("<h1>Field Notes</h1>");
    expect(html).toContain("/images/cover.png");
    expect(html).toContain("/images/notebook.png");
    expect(html).toContain('href="/articles/the-orchard-in-winter"');
    expect(html).toContain("The orchard in winter");
    expect(html).toContain(`${articles.length} articles so far`);
    expect(html).toContain('href="/articles.xml"');
    expect(html).toContain('href="/search"');
    expect(html).toContain('href="/tags/winter"');
    expect(html).toContain("Written by Aoi, Mei, Ren, and Sora");
    expect(html).toContain("Field note of the week");
  });
});

describe("articles index page", () => {
  it("is a static page with title and description", () => {
    expect(articlesRender).toBe("static");
    expect(articlesTitle(articlesLoad(loadContext({}, { locale: "en" as const })))).toBe(
      "Articles — Field Notes",
    );
    expect(
      articlesMeta(articlesLoad(loadContext({}, { locale: "en" as const }))).description,
    ).toContain("newest first");
  });

  it("loads every article newest first without a ctx", () => {
    const props = articlesLoad(loadContext({}, { locale: "en" as const }));
    expect(props.articles).toHaveLength(5);
    expect(props.page).toBe(1);
    expect(props.totalPages).toBe(3);
    expect(props.articles[0]?.id).toBe("the-orchard-in-winter");
    expect(props.articles.at(-1)?.id).toBe("first-frost-on-the-meadow");
  });

  it("renders the first page with search, tags, and pagination", () => {
    const html = renderPage(
      <ArticlesIndexPage
        {...articlesLoad(loadContext({}, { locale: "en" as const }))}
        params={{}}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("<h1>Articles</h1>");
    expect(html).toContain('action="/search"');
    for (const article of articlesLoad(loadContext({}, { locale: "en" as const })).articles) {
      expect(html).toContain(`href="/articles/${article.id}"`);
      expect(html).toContain(article.data.title);
      expect(html).toContain(article.data.description);
    }
    expect(html).toContain("Page 1 of 3");
    expect(html).toContain('href="/articles/page/2"');
    expect(html).not.toContain("Newer articles");
    expect(html).toContain('href="/tags/winter"');
    expect(html).toContain('href="/articles.xml"');
  });
});

describe("article page", () => {
  it("enumerates every article as a static path", () => {
    expect(articleRender).toBe("static");
    expect(articlePaths({ ctx: {}, locale: "en" }).map((path) => path.params.slug)).toEqual(
      articles.map((article) => article.id),
    );
  });

  it("loads the article and its author, with title and meta from props", () => {
    const props = loadProps(
      articleLoad(
        loadContext({}, { locale: "en" as const, params: { slug: "reading-a-riverbank" } }),
      ),
    );
    expect(props.article.data.title).toBe("Reading a riverbank");
    expect(props.author.data.name).toBe("Aoi");
    expect(articleTitle(props)).toBe("Reading a riverbank — Field Notes");
    expect(articleMeta(props).description).toContain("Cut banks");
    const html = renderPage(
      <ArticlePage {...props} params={{ slug: "article" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Rivers — Nov 18, 2026");
    expect(html).toContain('href="/authors/aoi"');
    expect(html).toContain('href="/tags/river"');
    expect(html).toContain("Related articles");
    expect(html).toContain('href="/articles/gravel-bars-after-the-flood"');
    expect(html).toContain("<h1>Reading a riverbank</h1>");
    expect(html).toContain("The cut bank");
  });

  it("returns notFound for an unknown slug", () => {
    const result = articleLoad(
      loadContext({}, { locale: "en" as const, params: { slug: "nope" } }),
    );
    expect(isNotFoundResult(result)).toBe(true);
    const empty = articleLoad(loadContext({}, { locale: "en" as const }));
    expect(isNotFoundResult(empty)).toBe(true);
  });
});

describe("shell pages", () => {
  it("renders the layout around page content", () => {
    const html = renderPage(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain('href="/style.css"');
    expect(html).toContain('href="/articles"');
    expect(html).toContain('href="/about"');
    expect(html).not.toContain("<aside>");
    expect(html).toContain('type="application/rss+xml"');
    expect(html).toContain("fictional journal of slow landscape observation");
  });

  it("renders a named slot the page fills, in the layout aside", () => {
    const html = renderPage(
      <Layout locale="en" params={{}} pathname="/" slots={{ aside: <p>note of the week</p> }}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("<aside><p>note of the week</p></aside>");
    expect(html.indexOf("note of the week")).toBeLessThan(html.indexOf("page body"));
  });

  it("renders the custom 404 page", () => {
    expect(notFoundTitle({ locale: "en" })).toContain("Not found");
    const html = renderPage(<NotFoundPage locale="en" />);
    expect(html).toContain("404 — off the map");
    expect(html).toContain('href="/articles"');
  });

  it("renders the custom 500 page", () => {
    expect(errorTitle({ locale: "en" })).toContain("Something went wrong");
    const html = renderPage(<ErrorPage locale="en" />);
    expect(html).toContain("500 — the notebook got wet");
    expect(html).toContain('href="/"');
  });
});

describe("japanese pages", () => {
  it("renders the home page in Japanese with localized links", () => {
    const props = homeLoad(loadContext({}, { locale: "ja" as const }));
    expect(props.articles[0]?.data.title).toBe("冬の果樹園");
    expect(homeTitle(props)).toBe("Field Notes");
    expect(homeMeta(props).description).toContain("ゆっくりした観察");
    const html = renderPage(<HomePage {...props} params={{}} pathname="/" searchParams={{}} />);
    expect(html).toContain("最新の記事");
    expect(html).toContain('href="/ja/articles/the-orchard-in-winter"');
    expect(html).toContain("12 件の記事");
    expect(html).toContain("著者：あおい、そら、めい、れん");
  });

  it("renders an article and the shell pages in Japanese", () => {
    const props = loadProps(
      articleLoad(
        loadContext({}, { locale: "ja" as const, params: { slug: "reading-a-riverbank" } }),
      ),
    );
    expect(props.article.data.title).toBe("川岸を読む");
    expect(props.author.data.name).toBe("あおい");
    const html = renderPage(
      <ArticlePage {...props} params={{ slug: "article" }} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("関連記事");
    expect(html).toContain('href="/ja/authors/aoi"');
    expect(notFoundTitle({ locale: "ja" })).toContain("見つかりません");
    expect(renderPage(<NotFoundPage locale="ja" />)).toContain('href="/ja/articles"');
    expect(errorTitle({ locale: "ja" })).toContain("問題が発生しました");
    expect(renderPage(<ErrorPage locale="ja" />)).toContain("ノートが濡れて");
    const layout = renderPage(
      <Layout locale="ja" params={{}} pathname="/ja/articles" slots={{}}>
        <p>本文</p>
      </Layout>,
    );
    expect(layout).toContain('href="/articles"');
    expect(layout).toContain("English");
    expect(layout).toContain('href="/ja/search"');
  });
});

import OfflinePage from "../routes/offline.tsx";

describe("offline page", () => {
  it("explains the offline fallback", () => {
    expect(renderPage(<OfflinePage />)).toContain("You are offline");
  });
});
