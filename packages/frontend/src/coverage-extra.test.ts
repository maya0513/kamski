import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import { renderMarkdown } from "./render/markdown.ts";
import { streamDocumentResponse } from "./render/stream-document.ts";
import { addPageRoute } from "./routing/manifest-pages.ts";
import {
  assertPageCacheStoreDeclaration,
  createPrefixedPageCacheStore,
  resolvePageCacheStore,
} from "@kamski-js/stores/internal";
import { cacheKeyFor, requestMayUseCache } from "./routing/page-cache.ts";
import { createMemoryPageCacheStore, type CachedPage } from "@kamski-js/stores";
import { errorFallbackText, notFoundResponse, outcomeToResponse } from "./routing/page-response.ts";
import { createRuntimeApp, createRuntimeHandler, staticFileCandidates } from "./routing/runtime.ts";
import { applyStaticHeaders, parseHeadersFile } from "./routing/security-headers.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";

describe("config body limit and required assets", () => {
  it("validates maxBodyBytes and requiredAssets", () => {
    expect(resolveConfig({ maxBodyBytes: 10 }).maxBodyBytes).toBe(10);
    expect(() => resolveConfig({ maxBodyBytes: 0 })).toThrow("maxBodyBytes");
    expect(() => resolveConfig({ maxBodyBytes: 1.5 })).toThrow("maxBodyBytes");
    expect(resolveConfig({ requiredAssets: ["./style.css"] }).requiredAssets).toEqual([
      "style.css",
    ]);
    expect(() => resolveConfig({ requiredAssets: "style.css" as never })).toThrow(
      "requiredAssets must be an array",
    );
    expect(() => resolveConfig({ requiredAssets: ["a.css", "./a.css"] })).toThrow("duplicate");
  });
});

describe("renderMarkdown unsafe html", () => {
  it("strips dangerous elements and attributes", () => {
    const scheme = ["java", "script"].join(""),
      unsafeLink = `<a href="${scheme}:alert(1)">link</a>`;
    const html = renderMarkdown(
      `# hi\n\n<script>alert(1)</script>\n\n<p onclick="x()">text</p>\n\n${unsafeLink}\n\n<input value="x">`,
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain(`${scheme}:`);
    expect(html).not.toContain("<input");
    expect(html).toContain("hi");
    expect(() => renderMarkdown(":::\n")).toThrow(
      "markdown directive (markdown line 1): closing ::: has no matching directive opening",
    );
  });
});

async function* streamChunks(chunks: string[]): AsyncGenerator<string, [], undefined> {
  yield* chunks;
  return [];
}

describe("streamDocumentResponse", () => {
  it("carries head and shell together in the first chunk and streams the tail", async () => {
    const response = await streamDocumentResponse(
      {
        body: streamChunks(["<main>a</main>", "<p>b</p>"]),
        meta: { description: "desc" },
        title: "t",
      },
      {
        alternates: [{ href: "/ja/", locale: "ja" }],
        defaultAlternateHref: "/",
        lang: "en",
        loaderSrc: "/assets/client.js",
        navigation: "document",
        pwa: { themeColor: "#111111" },
        site: "https://example.com",
        transformTail: (tail) => `${tail}<!--tail-->`,
      },
    );
    const chunks: string[] = [];
    for await (const chunk of response.body ?? []) {
      chunks.push(new TextDecoder().decode(chunk));
    }
    expect(chunks[0]).toContain("<title>t</title>");
    expect(chunks[0]).toContain("<main>a</main>");
    expect(chunks[0]).not.toContain("<p>b</p>");
    const text = chunks.join("");
    expect(text).toContain("<main>a</main>");
    expect(text).toContain("<p>b</p>");
    expect(text).toContain("<!--tail-->");
    expect(text).toContain('rel="manifest"');
  });

  it("streams an immediately finished body and honors cancel", async () => {
    const response = await streamDocumentResponse(
      { body: streamChunks([]), meta: undefined, title: "t" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "swap" },
    );
    expect(await response.text()).toContain("<title>t</title>");
    let returned = false;
    async function* cancellable(): AsyncGenerator<string, [], undefined> {
      try {
        yield "<main>x</main>";
        yield "<p>y</p>";
      } finally {
        returned = true;
      }
      return [];
    }
    const cancellableResponse = await streamDocumentResponse(
      { body: cancellable(), meta: undefined, title: "t" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    await cancellableResponse.body?.cancel();
    expect(returned).toBe(true);
  });
});

describe("addPageRoute", () => {
  it("rejects dynamic markdown routes", () => {
    expect(() => {
      addPageRoute({
        classifiedPattern: "/blog/[slug]",
        extensions: [".md"],
        file: "blog/[slug].md",
        i18n: undefined,
        routes: [],
        seenPatterns: new Set(),
      } as never);
    }).toThrow("markdown routes cannot be dynamic");
  });
});

const cachedPage: CachedPage = {
  meta: undefined,
  page: { bodyHtml: "<main>x</main>", islands: [] },
  title: "t",
};

describe("page cache stores", () => {
  it("round-trips through the memory and prefixed stores", async () => {
    const store = createMemoryPageCacheStore();
    await store.set("k", cachedPage, { tags: ["t"], ttlMs: 60_000 });
    expect(await store.get("k")).toEqual(cachedPage);
    expect(await store.tagGenerations?.(["t"])).toEqual([0]);
    await store.invalidateTags(["t"]);
    expect(await store.get("k")).toBeUndefined();
    const prefixed = createPrefixedPageCacheStore(store, "v1:");
    await prefixed.set("k", cachedPage, { tags: ["t"], ttlMs: 60_000 });
    expect(await prefixed.get("k")).toEqual(cachedPage);
    expect(await store.get("v1:k")).toEqual(cachedPage);
    expect(await prefixed.tagGenerations?.(["t"])).toEqual([0]);
    await prefixed.invalidateTags(["t"]);
    expect(await prefixed.get("k")).toBeUndefined();
  });

  it("validates store declarations", () => {
    const store = createMemoryPageCacheStore();
    expect(() => {
      assertPageCacheStoreDeclaration(store);
    }).not.toThrow();
    expect(() => {
      assertPageCacheStoreDeclaration(() => store);
    }).not.toThrow();
    expect(() => {
      assertPageCacheStoreDeclaration(null);
    }).toThrow("pageCacheStore must be");
    expect(() => {
      assertPageCacheStoreDeclaration({ get: () => undefined });
    }).toThrow("pageCacheStore must be");
    expect(resolvePageCacheStore(store, null)).toBe(store);
    expect(resolvePageCacheStore(() => store, null)).toBe(store);
    expect(() => resolvePageCacheStore(() => null, null)).toThrow("must resolve to");
  });
});

describe("errorFallbackText", () => {
  it("reads Error messages and stringifies the rest", () => {
    expect(errorFallbackText(new Error("boom"))).toBe("boom");
    expect(errorFallbackText("boom")).toBe("boom");
    expect(errorFallbackText(42)).toBe("42");
  });
});

describe("runtime app helpers", () => {
  it("builds an app and static candidates", () => {
    const app = createRuntimeApp({
      config: resolveConfig(),
      entry: fakeEntry(),
      feedPaths: ["/feed.xml"],
      hasError: false,
      hasNotfound: true,
      pages: ["/live"],
    });
    expect(app.feedPaths?.has("/feed.xml")).toBe(true);
    expect(staticFileCandidates("/")).toEqual(["index.html"]);
    expect(staticFileCandidates("/about")).toEqual(["about", "about.html", "about/index.html"]);
  });

  it("serves feeds with the rss content type", async () => {
    const app = createRuntimeApp({
      config: resolveConfig(),
      entry: fakeEntry(),
      feedPaths: ["/feed.xml"],
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const handler = createRuntimeHandler(app, async (pathname) =>
      pathname === "/feed.xml" ? new Response("<rss/>") : null,
    );
    const response = await handler(new Request("http://localhost/feed.xml"));
    expect(response.headers.get("content-type")).toContain("application/rss+xml");
    expect(await response.text()).toBe("<rss/>");
  });
});

describe("static header rules", () => {
  it("parses rules, detach lines, and placeholders", () => {
    const rules = parseHeadersFile(
      [
        "# comment",
        "  X-Orphan: value",
        "/blog/:slug",
        "  X-Slug: :slug",
        "  ! X-Frame-Options",
        "  !",
        "  malformed-line",
        "/empty",
        "",
        "/plain",
        "  X-Plain: yes",
      ].join("\n"),
    );
    expect(rules).toEqual([
      {
        detach: ["X-Frame-Options"],
        headers: [["X-Slug", ":slug"]],
        pattern: "/blog/:slug",
      },
      { detach: [], headers: [["X-Plain", "yes"]], pattern: "/plain" },
    ]);
    const response = applyStaticHeaders({
      csp: "default-src 'self'",
      pathname: "/blog/hello",
      response: new Response("<p>hi</p>", { headers: { "content-type": "text/html" } }),
      rules,
    });
    expect(response.headers.get("x-slug")).toBe("hello");
    expect(response.headers.get("x-frame-options")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBe("default-src 'self'");
  });

  it("applies wildcard rules and managed-header withdrawal", () => {
    const rules = parseHeadersFile("/*\n  Referrer-Policy: no-referrer\n  X-Star: :missing\n");
    const response = applyStaticHeaders({
      assetPath: "logo.svg",
      csp: undefined,
      pathname: "/logo.svg",
      response: new Response("<svg/>"),
      rules,
    });
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-star")).toBe(":missing");
    expect(response.headers.get("content-security-policy")).toBe("sandbox");
    const plain = applyStaticHeaders({
      csp: undefined,
      pathname: "/data.bin",
      response: new Response("x"),
      rules: [],
    });
    expect(plain.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("remaining branches", () => {
  it("keys cache entries by vary headers, present and missing", () => {
    const declaration = { tags: [], ttlMs: 1000, varyHeaders: ["accept-language"], varyQuery: [] };
    const withHeader = new Request("http://localhost/x", {
      headers: { "accept-language": "ja" },
    });
    expect(cacheKeyFor("base", withHeader, declaration)).toContain("2:ja");
    expect(cacheKeyFor("base", new Request("http://localhost/x"), declaration)).toContain("\n-");
  });

  it("localizes the not-found page path under i18n", async () => {
    const config = resolveConfig({ i18n: { locales: ["en", "ja"] }, lang: "en" });
    const seen: string[] = [];
    const renderer = {
      renderRoute: async (_pattern: string, pathname: string) => {
        seen.push(pathname);
        return rendered("nf", "nf-body");
      },
    };
    const localized = await notFoundResponse({
      config,
      hasNotfound: true,
      loaderSrc: "/assets/client.js",
      pathname: "/ja/missing",
      renderer,
    });
    expect(localized.status).toBe(404);
    const plain = await notFoundResponse({
      config: resolveConfig({
        i18n: { locales: ["en", "ja"], prefixDefaultLocale: true },
        lang: "en",
      }),
      hasNotfound: true,
      loaderSrc: "/assets/client.js",
      pathname: "/missing",
      renderer,
    });
    expect(plain.status).toBe(404);
    expect(seen).toEqual(["/ja/404", "/404"]);
  });

  it("answers 404 outside the locale shapes", async () => {
    const app = createRuntimeApp({
      config: resolveConfig({
        i18n: { locales: ["en", "ja"], prefixDefaultLocale: true },
        lang: "en",
      }),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: ["/live"],
    });
    const handler = createRuntimeHandler(app, async () => null);
    const response = await handler(new Request("http://localhost/live"));
    expect(response.status).toBe(404);
  });

  it("keeps declared framework headers and html asset types", () => {
    const response = applyStaticHeaders({
      assetPath: "about.html",
      csp: "default-src 'self'",
      pathname: "/about",
      response: new Response("<p>hi</p>", {
        headers: { "referrer-policy": "no-referrer" },
      }),
      rules: [],
    });
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  });
});

describe("last branches", () => {
  it("refuses cache for authorized requests", () => {
    const declaration = { tags: [], ttlMs: 1000, varyHeaders: [], varyQuery: [] };
    expect(
      requestMayUseCache(
        new Request("http://localhost/x", { headers: { authorization: "Bearer x" } }),
        declaration,
      ),
    ).toBe(false);
    expect(requestMayUseCache(new Request("http://localhost/x?a=1"), declaration)).toBe(false);
  });

  it("transforms html and falls back without a pathname", async () => {
    const config = resolveConfig({ i18n: { locales: ["en", "ja"] }, lang: "en" });
    const renderer = { renderRoute: async () => rendered("nf", "nf-body") };
    const response = await notFoundResponse({
      config,
      hasNotfound: true,
      loaderSrc: "/assets/client.js",
      renderer,
      transformHtml: (html) => `${html}<!--transformed-->`,
    });
    expect(await response.text()).toContain("<!--transformed-->");
    const noI18n = await notFoundResponse({
      config: resolveConfig(),
      hasNotfound: true,
      loaderSrc: "/assets/client.js",
      pathname: "/missing",
      renderer,
    });
    expect(noI18n.status).toBe(404);
    const outcome = await outcomeToResponse({
      config: resolveConfig(),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: rendered("t", "body"),
      renderer,
    });
    expect(outcome?.status).toBe(200);
  });

  it("skips content-type when the asset declares none", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/data",
      response: new Response(null),
      rules: parseHeadersFile("/*\n  X-Content-Type-Options: custom\n"),
    });
    expect(response.headers.get("x-content-type-options")).toBe("custom");
  });
});
