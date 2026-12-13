import { describe, expect, it } from "vite-plus/test";
import { renderSitemapXml } from "../src/build/sitemap.ts";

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
