import { describe, expect, it } from "vite-plus/test";
import { renderSitemapXml, sitemapPlan } from "../src/build/sitemap.ts";

describe("renderSitemapXml", () => {
  it("renders an empty urlset when there are no paths", () => {
    expect(renderSitemapXml("https://example.com", [])).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "</urlset>",
        "",
      ].join("\n"),
    );
  });

  it("joins the site base and each path into absolute URLs in order", () => {
    const xml = renderSitemapXml("https://example.com/base", ["/", "/about", "/blog/one"]);
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "  <url>",
        "    <loc>https://example.com/base/</loc>",
        "  </url>",
        "  <url>",
        "    <loc>https://example.com/base/about</loc>",
        "  </url>",
        "  <url>",
        "    <loc>https://example.com/base/blog/one</loc>",
        "  </url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
  });

  it("escapes XML special characters in URLs", () => {
    const xml = renderSitemapXml("https://example.com", ["/search?a=1&b=<2>"]);
    expect(xml).toContain("<loc>https://example.com/search?a=1&amp;b=&lt;2&gt;</loc>");
  });

  it("escapes double quotes in URLs", () => {
    const xml = renderSitemapXml("https://example.com", ['/a"b']);
    expect(xml).toContain("<loc>https://example.com/a&quot;b</loc>");
    expect(xml).not.toContain('a"b');
  });
});

function localize(path: string, locale: string): string {
  if (locale === "en") {
    return path;
  }
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

describe("sitemapPlan", () => {
  it("lists rendered static pages by default and opted-in server and client pages", () => {
    const plan = sitemapPlan({
      declarations: {
        "/": { render: "static" },
        "/app": { render: "client", sitemap: true },
        "/app/[id]": { render: "client", sitemap: ["/app/willow", "/app/cedar"] },
        "/guide/[slug]": { render: "static", sitemap: ["/guide/intro", "/guide/missing"] },
        "/hidden": { render: "static", sitemap: false },
        "/login": { render: "client" },
        "/status": { render: "server", sitemap: true },
      },
      i18n: undefined,
      routes: [
        { path: "/", pattern: "/" },
        { path: "/guide/intro", pattern: "/guide/[slug]" },
        { path: "/hidden", pattern: "/hidden" },
      ],
    });
    expect(plan.paths).toEqual([
      "/",
      "/app",
      "/app/willow",
      "/app/cedar",
      "/guide/intro",
      "/status",
    ]);
    expect(plan.alternatesByPath.size).toBe(0);
  });

  it("expands opted-in pages into locale variants with alternates", () => {
    const plan = sitemapPlan({
      declarations: {
        "/": { render: "static" },
        "/app/[id]": { render: "client", sitemap: ["/app/willow"] },
        "/guide/[slug]": { render: "static", sitemap: ["/guide/intro"] },
        "/status": { render: "server", sitemap: true },
      },
      i18n: { locales: ["en", "ja"], localize },
      routes: [
        {
          alternates: [
            { locale: "en", path: "/" },
            { locale: "ja", path: "/ja" },
          ],
          path: "/",
          pattern: "/",
        },
        {
          alternates: [
            { locale: "en", path: "/" },
            { locale: "ja", path: "/ja" },
          ],
          path: "/ja",
          pattern: "/",
        },
        { path: "/guide/intro", pattern: "/guide/[slug]" },
      ],
    });
    expect(plan.paths).toEqual([
      "/",
      "/ja",
      "/app/willow",
      "/ja/app/willow",
      "/guide/intro",
      "/status",
      "/ja/status",
    ]);
    expect(plan.alternatesByPath.get("/ja/app/willow")).toEqual([
      { locale: "en", path: "/app/willow" },
      { locale: "ja", path: "/ja/app/willow" },
    ]);
    expect(plan.alternatesByPath.get("/guide/intro")).toEqual([
      { locale: "en", path: "/guide/intro" },
    ]);
    expect(plan.alternatesByPath.get("/")).toEqual([
      { locale: "en", path: "/" },
      { locale: "ja", path: "/ja" },
    ]);
  });

  it("deduplicates paths declared more than once", () => {
    const plan = sitemapPlan({
      declarations: {
        "/app": { render: "client", sitemap: true },
        "/app/[id]": { render: "client", sitemap: ["/app"] },
      },
      i18n: undefined,
      routes: [],
    });
    expect(plan.paths).toEqual(["/app"]);
  });
});
