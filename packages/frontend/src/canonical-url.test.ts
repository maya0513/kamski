import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import { defineFeed } from "./feed.ts";
import { createRouter } from "./routing/router.ts";
import { createRuntimeHandler, type RuntimeApp } from "./routing/runtime.ts";
import { assertRouteModuleDeclarations } from "./routing/page-validation.ts";
import { fakeEntry, noStatic } from "./runtime.test-helpers.ts";

function app(overrides: Partial<RuntimeApp> = {}): RuntimeApp {
  return {
    config: resolveConfig({ title: "canonical test" }),
    entry: fakeEntry(),
    hasError: false,
    hasNotfound: true,
    pages: createRouter([
      { pattern: "/about", value: "/about" },
      { pattern: "/blog/[slug]", value: "/blog/[slug]" },
    ]),
    ...overrides,
  };
}

describe("canonical runtime URLs", () => {
  it("redirects page, static, feed, and og variants and 404s unknown variants", async () => {
    const handler = createRuntimeHandler(
      app({ feedPaths: new Set(["/feed.xml"]) }),
      async (pathname) => {
        await Promise.resolve();
        return pathname === "/robots.txt" ? new Response("robots") : null;
      },
    );
    const cases: [string, string][] = [
      ["http://localhost/about/?x=1", "/about?x=1"],
      ["http://localhost//blog//hello/", "/blog/hello"],
      ["http://localhost/robots.txt/", "/robots.txt"],
      ["http://localhost/feed.xml/", "/feed.xml"],
      ["http://localhost/og/about.png/", "/og/about.png"],
    ];
    const responses = await Promise.all(cases.map(async ([url]) => handler(new Request(url))));
    for (const [index, response] of responses.entries()) {
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(cases[index]?.[1]);
    }
    const unknown = await handler(new Request("http://localhost/nope/"));
    expect(unknown.status).toBe(404);
    const canonical = await handler(new Request("http://localhost/about"));
    expect(canonical.status).toBe(200);
  });

  it("redirects locale-prefixed variants to the canonical localized URL", async () => {
    const config = resolveConfig({
      i18n: { locales: ["en", "ja"], prefixDefaultLocale: true },
      lang: "en",
      title: "canonical test",
    });
    const handler = createRuntimeHandler(app({ config }), noStatic);
    const response = await handler(new Request("http://localhost/ja/about/"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/ja/about");
  });

  it("rejects non-canonical feed and sitemap path declarations", () => {
    expect(() =>
      defineFeed({ link: "https://example.com", path: "//feed.xml", title: "Feed" }, () => []),
    ).toThrow("feed path");
    expect(() => {
      assertRouteModuleDeclarations("/blog/[slug]", {
        default: (): null => null,
        sitemap: ["/blog/hello/"],
      });
    }).toThrow("sitemap paths");
    expect(() => {
      assertRouteModuleDeclarations("/blog/[slug]", {
        default: (): null => null,
        sitemap: ["/blog//hello"],
      });
    }).toThrow("sitemap paths");
  });
});
