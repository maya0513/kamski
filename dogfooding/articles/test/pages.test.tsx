import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { articles } from "../data.ts";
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

describe("home page", () => {
  it("is a static page with title and description", () => {
    expect(homeMode).toBe("ssg");
    expect(homeTitle).toBe("Field Notes");
    expect(homeMeta.description).toContain("slow observations");
  });

  it("loads the three latest articles and the total without a ctx", () => {
    const props = homeLoad();
    expect(props.total).toBe(articles.length);
    expect(props.articles.map((article) => article.slug)).toEqual([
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
    expect(props.articles).toHaveLength(articles.length);
    expect(props.articles[0]?.slug).toBe("the-orchard-in-winter");
    expect(props.articles.at(-1)?.slug).toBe("reading-a-riverbank");
  });

  it("renders links to every article and the feed", () => {
    const html = renderToString(<ArticlesIndexPage {...articlesLoad()} />);
    expect(html).toContain("<h1>Articles</h1>");
    for (const article of articles) {
      expect(html).toContain(`href="/articles/${article.slug}"`);
      expect(html).toContain(article.title);
      expect(html).toContain(article.description);
    }
    expect(html).toContain('href="/articles.xml"');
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
    expect(html).toContain('type="application/rss+xml"');
    expect(html).toContain("fictional journal of slow landscape observation");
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
