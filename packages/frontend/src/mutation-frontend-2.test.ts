import { describe, expect, it } from "vite-plus/test";
import { contentSecurityPolicy, validateCspConfig } from "./routing/csp.ts";
import { requestMayUseCache, responseMayBeCached } from "./routing/page-cache.ts";
import { comparePatterns, matchPattern } from "./routing/route-pattern.ts";
import { applyStaticHeaders, parseHeadersFile } from "./routing/security-headers.ts";

const declaration = { tags: [], ttlMs: 1000, varyHeaders: [], varyQuery: [] };

function cacheRequest(cacheControl: string): Request {
  return new Request("http://localhost/page", { headers: { "cache-control": cacheControl } });
}

function cacheResponse(cacheControl: string): Response {
  return new Response("body", { headers: { "cache-control": cacheControl } });
}

describe("csp declarations", () => {
  it("joins extra directive sources with spaces", () => {
    const policy = contentSecurityPolicy(
      { directives: { "worker-src": ["'self'", "blob:"] } },
      undefined,
    );
    expect(policy).toContain("worker-src 'self' blob:");
  });

  it("accepts ordinary sources and the nonce placeholder", () => {
    expect(validateCspConfig({ directives: { "script-src": ["https:", "'nonce'"] } })).toEqual({
      directives: { "script-src": ["https:", "'nonce'"] },
    });
    expect(() => validateCspConfig({ directives: { "script-src": ["'nonce-abc'"] } })).toThrow(
      "csp.directives.script-src has an invalid source: 'nonce-abc'",
    );
  });
});

describe("page cache directives", () => {
  it("only honors no-cache and no-store as whole directives", () => {
    expect(requestMayUseCache(cacheRequest("xno-cache"), declaration)).toBe(true);
    expect(requestMayUseCache(cacheRequest("max-age=0, no-cache"), declaration)).toBe(false);
    expect(requestMayUseCache(cacheRequest("NO-CACHE"), declaration)).toBe(false);
    expect(requestMayUseCache(cacheRequest("no-store"), declaration)).toBe(false);
  });

  it("only honors private and no-store as whole response directives", () => {
    expect(responseMayBeCached(cacheResponse("xprivate"))).toBe(true);
    expect(responseMayBeCached(cacheResponse("max-age=0, private"))).toBe(false);
    expect(responseMayBeCached(cacheResponse("PRIVATE"))).toBe(false);
    expect(responseMayBeCached(cacheResponse("no-store"))).toBe(false);
  });

  it("uses the cache for a bare trailing question mark", () => {
    expect(requestMayUseCache(new Request("http://localhost/page?"), declaration)).toBe(true);
    expect(requestMayUseCache(new Request("http://localhost/page?a=1"), declaration)).toBe(false);
  });
});

describe("route pattern params", () => {
  it("defines params as writable configurable own properties", () => {
    const rest = matchPattern("/files/[...path]", "/files/a/b"),
      param = matchPattern("/users/[id]", "/users/7");
    expect(Object.getOwnPropertyDescriptor(rest, "path")).toEqual({
      configurable: true,
      enumerable: true,
      value: ["a", "b"],
      writable: true,
    });
    expect(Object.getOwnPropertyDescriptor(param, "id")).toEqual({
      configurable: true,
      enumerable: true,
      value: "7",
      writable: true,
    });
  });

  it("orders equal-rank patterns lexicographically", () => {
    expect(comparePatterns("/a", "/a")).toBe(0);
    expect(comparePatterns("/b", "/a")).toBe(1);
    expect(comparePatterns("/a", "/b")).toBe(-1);
  });
});

describe("headers file parsing", () => {
  it("ignores indented comment lines", () => {
    const rules = parseHeadersFile("/a\n  # X-Comment: yes\n  X-A: 1\n");
    expect(rules).toEqual([{ detach: [], headers: [["X-A", "1"]], pattern: "/a" }]);
  });

  it("trims the pattern line", () => {
    const rules = parseHeadersFile("/a \n  X-A: 1\n");
    expect(rules).toEqual([{ detach: [], headers: [["X-A", "1"]], pattern: "/a" }]);
  });
});

describe("static header rules", () => {
  it("does not treat a colon inside a segment as a placeholder", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/xhello",
      response: new Response("body"),
      rules: [{ headers: [["X-Slug", ":slug"]], pattern: "/x:slug" }],
    });
    expect(response.headers.get("x-slug")).toBeNull();
  });

  it("matches a star segment by prefix and suffix", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/acac",
      response: new Response("body"),
      rules: [{ headers: [["X-Star", "yes"]], pattern: "/a*c" }],
    });
    expect(response.headers.get("x-star")).toBe("yes");
  });

  it("infers content types for css, js, json, and xml assets", () => {
    const cases: [string, string][] = [
      ["style.css", "text/css; charset=utf-8"],
      ["style.min.css", "text/css; charset=utf-8"],
      ["app.js", "text/javascript; charset=utf-8"],
      ["data.json", "application/json"],
      ["feed.xml", "application/xml"],
    ];
    for (const [assetPath, contentType] of cases) {
      const response = applyStaticHeaders({
        assetPath,
        csp: undefined,
        pathname: `/${assetPath}`,
        response: new Response("body"),
        rules: [],
      });
      expect(response.headers.get("content-type")).toBe(contentType);
    }
  });

  it("keeps an existing referrer policy under a wildcard rule", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/page",
      response: new Response("body", { headers: { "referrer-policy": "no-referrer" } }),
      rules: [{ headers: [["X-A", "1"]], pattern: "/*" }],
    });
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-a")).toBe("1");
  });

  it("replaces generic content types with the inferred asset type", () => {
    for (const existing of [
      "application/octet-stream",
      "text/plain",
      "text/plain; charset=utf-8",
    ]) {
      const response = applyStaticHeaders({
        assetPath: "style.css",
        csp: undefined,
        pathname: "/style.css",
        response: new Response("body", { headers: { "content-type": existing } }),
        rules: [],
      });
      expect(response.headers.get("content-type")).toBe("text/css; charset=utf-8");
    }
  });

  it("matches rules against a slash-prefixed asset path", () => {
    const response = applyStaticHeaders({
      assetPath: "/file.css",
      csp: undefined,
      pathname: "/other",
      response: new Response("body"),
      rules: [{ headers: [["X-A", "1"]], pattern: "/file.css" }],
    });
    expect(response.headers.get("x-a")).toBe("1");
  });
});
