import { isNotFoundResult, loadContext, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { getCollection } from "../.kamski/content.ts";
import NotFoundPage, { title as notFoundTitle } from "../routes/_404.tsx";
import ErrorPage, { title as errorTitle } from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, {
  load as homeLoad,
  meta as homeMeta,
  mode as homeMode,
  title as homeTitle,
} from "../routes/index.tsx";
import ArticlesIndexPage, {
  load as articlesLoad,
  meta as articlesMeta,
  mode as articlesMode,
  title as articlesTitle,
} from "../routes/articles/index.tsx";
import ArticlePage, {
  getStaticPaths as articlePaths,
  load as articleLoad,
  meta as articleMeta,
  mode as articleMode,
  title as articleTitle,
} from "../routes/articles/[slug].tsx";

const articles = getCollection("articles");

describe("home page", () => {
  it("is a static page with title and description", () => {
    expect(homeMode).toBe("ssg");
    expect(homeTitle).toBe("Field Notes");
    expect(homeMeta.description).toContain("slow observations");
  });

  it("loads the three latest articles and the total without a ctx", () => {
    const props = homeLoad();
    expect(props.total).toBe(articles.length);
    expect(props.articles.map((article) => article.id)).toEqual([
      "the-orchard-in-winter",
      "night-sky-over-the-marsh",
      "walking-the-ridge-line",
    ]);
  });

  it("renders the introduction, images, and latest articles", () => {
    const html = renderToString(<HomePage {...homeLoad()} />);
    expect(html).toContain("<h1>Field Notes</h1>");
    expect(html).toContain("/images/cover.png");
    expect(html).toContain("/images/notebook.png");
    expect(html).toContain('href="/articles/the-orchard-in-winter"');
    expect(html).toContain("The orchard in winter");
    expect(html).toContain(`${articles.length} articles so far`);
    expect(html).toContain('href="/articles.xml"');
    expect(html).toContain('href="/search"');
    expect(html).toContain('href="/tags/winter"');
    expect(html).toContain("Written by Aoi, Mei, Ren, Sora");
    expect(html).toContain("Field note of the week");
  });
});

describe("articles index page", () => {
  it("is a static page with title and description", () => {
    expect(articlesMode).toBe("ssg");
    expect(articlesTitle).toBe("Articles — Field Notes");
    expect(articlesMeta.description).toContain("newest first");
  });

  it("loads every article newest first without a ctx", () => {
    const props = articlesLoad();
    expect(props.articles).toHaveLength(5);
    expect(props.page).toBe(1);
    expect(props.totalPages).toBe(3);
    expect(props.articles[0]?.id).toBe("the-orchard-in-winter");
    expect(props.articles.at(-1)?.id).toBe("first-frost-on-the-meadow");
  });

  it("renders the first page with search, tags, and pagination", () => {
    const html = renderToString(<ArticlesIndexPage {...articlesLoad()} />);
    expect(html).toContain("<h1>Articles</h1>");
    expect(html).toContain('action="/search"');
    for (const article of articlesLoad().articles) {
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
    expect(articleMode).toBe("ssg");
    expect(articlePaths().map((path) => path.params.slug)).toEqual(
      articles.map((article) => article.id),
    );
  });

  it("loads the article and its author, with title and meta from props", () => {
    const props = loadProps(
      articleLoad(loadContext({}, { params: { slug: "reading-a-riverbank" } })),
    );
    expect(props.article.data.title).toBe("Reading a riverbank");
    expect(props.author.data.name).toBe("Aoi");
    expect(articleTitle(props)).toBe("Reading a riverbank — Field Notes");
    expect(articleMeta(props).description).toContain("Cut banks");
    const html = renderToString(<ArticlePage {...props} />);
    expect(html).toContain("Rivers — 2026-11-18, by");
    expect(html).toContain('href="/authors/aoi"');
    expect(html).toContain('href="/tags/river"');
    expect(html).toContain("Related articles");
    expect(html).toContain('href="/articles/gravel-bars-after-the-flood"');
    expect(html).toContain("<h1>Reading a riverbank</h1>");
    expect(html).toContain("The cut bank");
  });

  it("returns notFound for an unknown slug", () => {
    const result = articleLoad(loadContext({}, { params: { slug: "nope" } }));
    expect(isNotFoundResult(result)).toBe(true);
    const empty = articleLoad(loadContext({}));
    expect(isNotFoundResult(empty)).toBe(true);
  });
});

describe("shell pages", () => {
  it("renders the layout around page content", () => {
    const html = renderToString(
      <Layout params={{}} slots={{}}>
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
    const html = renderToString(
      <Layout params={{}} slots={{ aside: <p>note of the week</p> }}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("<aside><p>note of the week</p></aside>");
    expect(html.indexOf("note of the week")).toBeLessThan(html.indexOf("page body"));
  });

  it("renders the custom 404 page", () => {
    expect(notFoundTitle).toContain("Not found");
    const html = renderToString(<NotFoundPage />);
    expect(html).toContain("404 — off the map");
    expect(html).toContain('href="/articles"');
  });

  it("renders the custom 500 page", () => {
    expect(errorTitle).toContain("Something went wrong");
    const html = renderToString(<ErrorPage />);
    expect(html).toContain("500 — the notebook got wet");
    expect(html).toContain('href="/"');
  });
});
