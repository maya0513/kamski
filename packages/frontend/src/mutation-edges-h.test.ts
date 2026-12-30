import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import { defineFeed, type FeedDeclaration } from "./feed.ts";
import { parseFrontmatter } from "./render/frontmatter.ts";
import { renderMarkdown } from "./render/markdown.ts";
import { metaHead } from "./render/meta-head.ts";
import { contentSecurityPolicy } from "./routing/csp.ts";
import { normalizePageCache } from "./routing/load.ts";
import { addPageRoute, type RouteDefinition } from "./routing/manifest-pages.ts";
import { assertPageMeta } from "./routing/page-meta.ts";
import { errorResponse, outcomeToResponse } from "./routing/page-response.ts";
import { resolveConfig } from "./config.ts";
import { sortByPattern } from "./routing/router.ts";
import { applyStaticHeaders } from "./routing/security-headers.ts";
import { deserialize, serialize } from "./serializer.ts";
import { createStaticResolver, type StaticFileReader } from "./server/static-files.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";

describe("feed and serializer edges", () => {
  it("names the exact feed link type problem", () => {
    const base = {
      description: "d",
      language: "en",
      link: "https://example.com",
      path: "/feed.xml",
      title: "t",
    };
    expect(() => defineFeed({ ...base, link: 42 } as unknown as FeedDeclaration, () => [])).toThrow(
      new TypeError('feed link must be an absolute URL such as "https://example.com/feed"'),
    );
  });

  it("counts depth through plain object and map entries", () => {
    const message = "encoded nesting exceeds the serializer max depth of 1";
    expect(() => deserialize('["obj",0,[["a",["obj",1,[["b",1]]]]]]', { maxDepth: 1 })).toThrow(
      message,
    );
    expect(() => deserialize('["map",0,[[["arr",1,[1]],2]]]', { maxDepth: 1 })).toThrow(message);
    expect(() => deserialize('["map",0,[[1,["arr",1,[2]]]]]', { maxDepth: 1 })).toThrow(message);
  });

  it("detects a repeated object added after the seen-set threshold", () => {
    const shared = { shared: true };
    const items: unknown[] = [
      shared,
      shared,
      ...Array.from({ length: 200 }, (_, index) => ({ index })),
    ];
    expect(serialize(items).startsWith('["json"')).toBe(false);
    const back = deserialize(serialize(items)) as unknown[];
    expect(back[0]).toBe(back[1]);
  });

  it("does not take the plain-json path for a sparse array", () => {
    const sparse: unknown[] = [1, 2, 3];
    Reflect.deleteProperty(sparse, 1);
    expect(serialize(sparse)).not.toBe('["json",[1,null,3]]');
    expect(deserialize(serialize(sparse))).toEqual([1, null, 3]);
    expect(serialize(sparse)).toContain('"arr"');
  });
});

describe("static and header edges", () => {
  it("serves html and svg with their exact mime types", async () => {
    const files: Record<string, string> = {
      [join("/out", "page.html")]: "<p>x</p>",
      [join("/out", "icon.svg")]: "<svg></svg>",
    };
    const read: StaticFileReader = async (path) => {
      await Promise.resolve();
      const body = files[path];
      return body === undefined ? null : new TextEncoder().encode(body);
    };
    const resolve = createStaticResolver("/out", read);
    const request = new Request("http://localhost/");
    const html = await resolve("/page.html", request);
    const svg = await resolve("/icon.svg", request);
    expect(html?.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(svg?.headers.get("content-type")).toBe("image/svg+xml");
    expect(svg?.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("applies the svg policy to a parameterized svg content type", () => {
    const response = applyStaticHeaders({
      csp: "default-src 'self'",
      pathname: "/icon.svg",
      response: new Response(null, {
        headers: { "content-type": "image/svg+xml; charset=utf-8" },
      }),
      rules: [],
    });
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    const html = applyStaticHeaders({
      csp: "default-src 'self'",
      pathname: "/page.html",
      response: new Response(null, {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      rules: [],
    });
    expect(html.headers.get("content-security-policy")).toBe("default-src 'self'");
  });

  it("substitutes two named captures and a splat in one pattern", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/users/alice/posts/42",
      response: new Response(null),
      rules: [
        {
          detach: [],
          headers: [["X-Who", ":name-:id-:splat"]],
          pattern: "/users/:name/posts/:id",
        },
        { detach: [], headers: [["X-Splat", "yes"]], pattern: "/users/*" },
      ],
    });
    expect(response.headers.get("x-who")).toBe("alice-42-:splat");
    expect(response.headers.get("x-splat")).toBe("yes");
  });
});

describe("csp, cache, and manifest edges", () => {
  it("drops empty declared directives exactly", () => {
    const policy = contentSecurityPolicy(
      { directives: { "img-src": [], "script-src": [] } },
      "abc",
    );
    expect(policy).not.toContain("img-src");
    expect(policy).not.toContain("script-src");
    expect(policy).toContain("default-src 'self'");
  });

  it("keeps tag and varyQuery case while lowercasing varyHeaders", () => {
    const normalized = normalizePageCache("/p", {
      tags: [defineCacheTag("News")],
      ttlSeconds: 1,
      varyHeaders: ["X-Custom"],
      varyQuery: ["Page"],
    });
    expect(normalized.tags).toEqual(["News"]);
    expect(normalized.varyQuery).toEqual(["Page"]);
    expect(normalized.varyHeaders).toEqual(["x-custom"]);
  });

  it("merges a localized markdown page beside other routes", () => {
    const i18n = { defaultLocale: "en", locales: ["en", "ja"] };
    const routes: RouteDefinition[] = [{ file: "a.tsx", kind: "page", pattern: "/a" }];
    const seenPatterns = new Map<string, string>([["/a", "a.tsx"]]);
    addPageRoute({ classifiedPattern: "/guide", file: "guide.md", i18n, routes, seenPatterns });
    addPageRoute({
      classifiedPattern: "/guide.ja",
      file: "guide.ja.md",
      i18n,
      routes,
      seenPatterns,
    });
    expect(routes).toHaveLength(2);
    expect(routes[1]).toEqual({
      file: "guide.md",
      kind: "page",
      markdown: true,
      markdownFiles: { en: "guide.md", ja: "guide.ja.md" },
      pattern: "/guide",
    });
  });

  it("adds markdown over a plain route when the pattern was not seen", () => {
    const i18n = { defaultLocale: "en", locales: ["en", "ja"] };
    const routes: RouteDefinition[] = [{ file: "guide.tsx", kind: "page", pattern: "/guide" }];
    addPageRoute({
      classifiedPattern: "/guide",
      file: "guide.md",
      i18n,
      routes,
      seenPatterns: new Map(),
    });
    expect(routes).toHaveLength(2);
    expect(routes[1]).toEqual({
      file: "guide.md",
      kind: "page",
      markdown: true,
      pattern: "/guide",
    });
  });

  it("adds a plain page over an existing markdown route when unseen", () => {
    const i18n = { defaultLocale: "en", locales: ["en", "ja"] };
    const routes: RouteDefinition[] = [
      { file: "guide.md", kind: "page", markdown: true, pattern: "/guide" },
    ];
    addPageRoute({
      classifiedPattern: "/guide",
      file: "guide.tsx",
      i18n,
      routes,
      seenPatterns: new Map(),
    });
    expect(routes).toHaveLength(2);
    expect(routes[1]).toEqual({ file: "guide.tsx", kind: "page", pattern: "/guide" });
  });
});

describe("page meta, response, and router edges", () => {
  it("names the exact empty structured-data type problem", () => {
    expect(() => assertPageMeta({ structuredData: { "@type": "" } }, "page /p:")).toThrow(
      new Error(
        'page /p: meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }',
      ),
    );
  });

  it("renders the error page at the /500 pattern and pathname", async () => {
    const seen: string[] = [];
    const response = await errorResponse({
      config: resolveConfig({ site: "https://example.com" }),
      fallbackText: "fallback",
      hasError: true,
      loaderSrc: "/assets/client.js",
      pathname: "/broken",
      renderer: {
        renderRoute: async (pattern: string, pathname: string) => {
          seen.push(pattern, pathname);
          await Promise.resolve();
          return {
            ...rendered("Error", "error-body"),
            meta: { ogImage: {} },
          };
        },
      },
    });
    expect(seen).toEqual(["/500", "/500"]);
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("https://example.com/og/500.png");
  });

  it("answers an empty outcome with null", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig(),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: {} as never,
      renderer: fakeEntry(),
    });
    expect(response).toBeNull();
  });

  it("orders equal-rank patterns and keeps many duplicates stable", () => {
    const reversed = Array.from({ length: 26 }, (_, index) => ({
      pattern: `/${String.fromCodePoint(122 - index)}`,
    }));
    expect(sortByPattern(reversed).map((item) => item.pattern)).toEqual(
      reversed.toReversed().map((item) => item.pattern),
    );
    const duplicates = Array.from({ length: 20 }, (_, id) => ({ id, pattern: "/a" }));
    expect(sortByPattern(duplicates).map((item) => item.id)).toEqual(
      duplicates.map((item) => item.id),
    );
  });

  it("omits og:image for a page without ogImage at a pathname", () => {
    const head = metaHead({ meta: {}, pathname: "/p", site: "https://example.com", title: "T" });
    expect(head).not.toContain("og:image");
    expect(head).toContain('<meta name="twitter:card" content="summary">');
  });
});

describe("frontmatter and markdown edges", () => {
  it("parses a closed block and nested lists across blank lines exactly", () => {
    expect(parseFrontmatter("---\ntitle: Hi\n---\nBody", "a.md")).toEqual({
      body: "Body",
      data: { title: "Hi" },
    });
    expect(parseFrontmatter("---\ntags:\n  - a\n   \n\n  - b\n---\nBody", "a.md").data).toEqual({
      tags: ["a", "b"],
    });
    expect(() => parseFrontmatter("---\ntags:\n  -\n  - b\n---\nBody", "a.md")).toThrow(
      'frontmatter: frontmatter list item has no value: write a scalar after "- " (a.md line 3)',
    );
  });

  it("removes dangerous markup without leaving replacement text", () => {
    for (const source of [
      "<script>alert(1)</script>",
      "<SCRIPT>alert(1)</SCRIPT>",
      '<input value="x">',
      '<INPUT value="x">',
      '<p onclick="go(1)">hi</p>',
      "<p onclick='go(1)'>hi</p>",
      "<p onclick=go(1)>hi</p>",
      '<p ONCLICK="go(1)">hi</p>',
      '<a href="javascript:alert(1)">hi</a>',
      "<a href='javascript:alert(1)'>hi</a>",
      '<a HREF="JAVASCRIPT:alert(1)">hi</a>',
    ]) {
      const html = renderMarkdown(`${source}\n\nkeep`);
      expect(html).not.toContain("Stryker");
      expect(html).not.toContain("alert");
      expect(html).not.toContain("onclick");
      expect(html).not.toContain("ONCLICK");
      expect(html.toLowerCase()).not.toContain(["java", "script:"].join(""));
      expect(html).toContain("keep");
      expect(html).not.toContain("o(1)");
    }
    expect(renderMarkdown("<p onclick=go(1)>hi</p>\n\nkeep")).toBe("<p>hi</p><p>keep</p>\n");
    expect(renderMarkdown('<INPUT value="x">\n\nkeep')).not.toContain("INPUT");
  });
});
