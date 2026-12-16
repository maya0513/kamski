import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { contentSecurityPolicy } from "../src/routing/csp.ts";
import { addPageRoute, patternFor, type RouteDefinition } from "../src/routing/manifest-pages.ts";
import { requestMayUseCache } from "../src/routing/page-cache.ts";
import { routeModule } from "../src/routing/page-declaration.ts";
import { resolvePageMeta } from "../src/routing/page-head.ts";
import { assertPageMeta } from "../src/routing/page-meta.ts";
import { errorResponse, outcomeToResponse } from "../src/routing/page-response.ts";
import {
  assertLayoutDeclaration,
  assertRouteModuleDeclarations,
} from "../src/routing/page-validation.ts";
import { createRouter, sortByPattern } from "../src/routing/router.ts";
import { fakeEntry, rendered } from "./runtime-helpers.ts";

describe("router edges", () => {
  it("matches a rest route and the root route at the root", () => {
    const rest = createRouter([{ pattern: "/[...rest]", value: "rest" }]);
    expect(rest.match("/")).toEqual({ params: { rest: "" }, pattern: "/[...rest]", value: "rest" });
    const root = createRouter([{ pattern: "/", value: "root" }]);
    expect(root.match("//")?.value).toBe("root");
  });

  it("orders equal-rank patterns by pattern and keeps duplicates stable", () => {
    expect(
      sortByPattern([{ pattern: "/b/[x]" }, { pattern: "/a/[x]" }]).map((item) => item.pattern),
    ).toEqual(["/a/[x]", "/b/[x]"]);
    const first = { id: 1, pattern: "/a" },
      second = { id: 2, pattern: "/a" };
    expect(sortByPattern([first, second])).toEqual([first, second]);
  });
});

describe("manifest page edges", () => {
  const i18n = { defaultLocale: "en", locales: ["en", "ja"] };

  it("strips the markdown extension and ignores a hidden locale suffix", () => {
    expect(patternFor("about.md", false)).toBe("/about");
    const routes: RouteDefinition[] = [];
    addPageRoute({
      classifiedPattern: "/guide/.ja",
      file: "guide/.ja.md",
      i18n,
      routes,
      seenPatterns: new Map(),
    });
    expect(routes).toEqual([
      { file: "guide/.ja.md", kind: "page", markdown: true, pattern: "/guide/.ja" },
    ]);
  });

  it("keeps the default locale file when merging a localized page", () => {
    const routes: RouteDefinition[] = [];
    const seenPatterns = new Map<string, string>();
    addPageRoute({ classifiedPattern: "/guide", file: "guide.md", i18n, routes, seenPatterns });
    addPageRoute({
      classifiedPattern: "/guide.ja",
      file: "guide.ja.md",
      i18n,
      routes,
      seenPatterns,
    });
    expect(routes).toEqual([
      {
        file: "guide.md",
        kind: "page",
        markdown: true,
        markdownFiles: { en: "guide.md", ja: "guide.ja.md" },
        pattern: "/guide",
      },
    ]);
  });

  it("adds dynamic and plain pages without markdown marking", () => {
    const routes: RouteDefinition[] = [];
    const seenPatterns = new Map<string, string>();
    addPageRoute({ classifiedPattern: "/[id]", file: "[id].tsx", i18n, routes, seenPatterns });
    addPageRoute({ classifiedPattern: "/about", file: "about.tsx", i18n, routes, seenPatterns });
    expect(routes).toEqual([
      { file: "[id].tsx", kind: "page", pattern: "/[id]" },
      { file: "about.tsx", kind: "page", pattern: "/about" },
    ]);
  });

  it("rejects markdown over an existing plain route and beside other routes", () => {
    const routes: RouteDefinition[] = [{ file: "guide.tsx", kind: "page", pattern: "/guide" }];
    expect(() => {
      addPageRoute({
        classifiedPattern: "/guide",
        file: "guide.md",
        i18n,
        routes,
        seenPatterns: new Map([["/guide", "guide.tsx"]]),
      });
    }).toThrow("duplicate route pattern /guide: guide.tsx and guide.md");
    const other: RouteDefinition[] = [{ file: "a.tsx", kind: "page", pattern: "/a" }];
    addPageRoute({
      classifiedPattern: "/b",
      file: "b.md",
      i18n: undefined,
      routes: other,
      seenPatterns: new Map([["/a", "a.tsx"]]),
    });
    expect(other[1]).toEqual({ file: "b.md", kind: "page", markdown: true, pattern: "/b" });
  });
});

async function* streamBody(): AsyncGenerator<string, [], undefined> {
  yield "<p>hi</p>";
  return [];
}

describe("page response edges", () => {
  it("renders the declared error page and falls back on renderer failure", async () => {
    const seen: string[] = [];
    const renderer = {
      renderRoute: async (pattern: string) => {
        seen.push(pattern);
        await Promise.resolve();
        return rendered("Error", "error-body");
      },
    };
    const response = await errorResponse({
      config: resolveConfig(),
      fallbackText: "fallback",
      hasError: true,
      loaderSrc: "/assets/client.js",
      renderer,
    });
    expect(seen).toEqual(["/500"]);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("error-body");
    const failed = await errorResponse({
      config: resolveConfig(),
      fallbackText: "fallback text",
      hasError: true,
      loaderSrc: "/assets/client.js",
      renderer: {
        renderRoute: async () => {
          await Promise.resolve();
          throw new Error("boom");
        },
      },
    });
    expect(failed.status).toBe(500);
    expect(await failed.text()).toBe("fallback text");
  });

  it("answers a notfound outcome with the not found response", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig(),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { notfound: true },
      renderer: fakeEntry(),
    });
    expect(response?.status).toBe(404);
    expect(await response?.text()).toBe("not found");
  });

  it("carries pwa links into a streamed document", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig({
        pwa: {
          backgroundColor: "#ffffff",
          icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
          name: "Notes",
          themeColor: "#111111",
        },
      }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { stream: { body: streamBody(), meta: undefined, title: "T" } },
      renderer: fakeEntry(),
    });
    const text = await response?.text();
    expect(text).toContain("manifest");
    expect(text).toContain("#111111");
  });
});

describe("csp and cache edges", () => {
  it("renders a lone value-less directive and drops an empty script-src", () => {
    const defaults = [
      "default-src",
      "script-src",
      "style-src",
      "img-src",
      "font-src",
      "connect-src",
      "media-src",
      "object-src",
      "base-uri",
      "form-action",
      "frame-ancestors",
    ];
    const directives: Record<string, string[] | true> = { "block-all-mixed-content": true };
    for (const name of defaults) {
      directives[name] = [];
    }
    expect(contentSecurityPolicy({ directives }, "abc")).toBe("block-all-mixed-content");
    const policy = contentSecurityPolicy({ directives: { "script-src": [] } }, "abc");
    expect(policy).not.toContain("script-src");
    expect(policy).not.toContain("nonce-abc");
  });

  it("never uses the page cache for a cookie request", () => {
    expect(
      requestMayUseCache(new Request("http://localhost/x", { headers: { cookie: "a=b" } }), {
        tags: [],
        ttlMs: 1000,
        varyHeaders: [],
        varyQuery: [],
      }),
    ).toBe(false);
  });
});

const component = (): null => null;

describe("page meta and declaration edges", () => {
  it("names exact meta problems and accepts an ogImage description", () => {
    expect(() => assertPageMeta({ structuredData: { headline: "x" } }, "page /p:")).toThrow(
      new TypeError(
        'page /p: meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }',
      ),
    );
    expect(assertPageMeta({ ogImage: { description: "d" } }, "page /p:").ogImage).toEqual({
      description: "d",
    });
    expect(() => assertPageMeta({ bogus: "x" }, "page /p:")).toThrow(
      'page /p: unknown meta field "bogus": known meta fields are description, image, imageAlt, type, canonical, robots, structuredData, ogImage',
    );
  });

  it("returns a declared meta object as declared", () => {
    const meta = { description: "d" };
    expect(resolvePageMeta({ mod: { meta }, pattern: "/p", props: {} })).toBe(meta);
  });

  it("names exact render, navigation, sitemap, and layout problems", () => {
    expect(() => {
      assertRouteModuleDeclarations("/p", { default: component, render: 42 } as never);
    }).toThrow(new TypeError('page /p must declare render as "static", "server", or "client"'));
    expect(() => {
      assertRouteModuleDeclarations("/p", { default: component, navigation: 42 } as never);
    }).toThrow(new TypeError('page /p must declare navigation as "document", "swap", or "spa"'));
    expect(() => {
      assertRouteModuleDeclarations("/[id]", {
        default: component,
        sitemap: [42],
      } as never);
    }).toThrow(
      new TypeError(
        "page /[id] must declare sitemap paths as absolute paths without a query or fragment: 42",
      ),
    );
    expect(() => assertLayoutDeclaration("/p", { bogus: component })).toThrow(
      'layout /p declaration has an unknown field "bogus": known fields are loading, error, notFound',
    );
    expect(() => routeModule({ default: component, page: { bogus: true } } as never)).toThrow(
      'page declaration has an unknown field "bogus": known fields are render, navigation, load, getStaticPaths, cache, streaming, loading, error, notFound, title, meta, data, sitemap',
    );
  });
});
