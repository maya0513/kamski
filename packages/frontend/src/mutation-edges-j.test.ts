import { describe, expect, it } from "vite-plus/test";
import { buildUrl, parseRouteSegments } from "./client/api-url.ts";
import { applyStaticHeaders } from "./routing/security-headers.ts";
import { deserialize, serialize } from "./serializer.ts";
import { MIME_TYPES } from "./server/static-files.ts";

describe("static content types", () => {
  it("names the html and svg content types exactly", () => {
    expect(MIME_TYPES[".html"]).toBe("text/html; charset=utf-8");
    expect(MIME_TYPES[".svg"]).toBe("image/svg+xml");
  });
});

describe("static header rules", () => {
  it("matches rules against both the asset path and the pathname", () => {
    const response = applyStaticHeaders({
      assetPath: "assets/app.css",
      csp: undefined,
      pathname: "/styles",
      response: new Response("x", { headers: { "content-type": "text/css" } }),
      rules: [
        {
          detach: [],
          headers: [["x-asset", "yes"]],
          pattern: "/assets/*",
        },
        {
          detach: [],
          headers: [["x-path", "yes"]],
          pattern: "/styles",
        },
      ],
    });
    expect(response.headers.get("x-asset")).toBe("yes");
    expect(response.headers.get("x-path")).toBe("yes");
  });

  it("substitutes every named placeholder in a header pattern", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/en/docs/intro",
      response: new Response("x", { headers: { "content-type": "text/html" } }),
      rules: [
        {
          detach: [],
          headers: [["x-route", ":locale/:page"]],
          pattern: "/:locale/docs/:page",
        },
      ],
    });
    expect(response.headers.get("x-route")).toBe("en/intro");
  });
});

describe("serializer encoded forms", () => {
  it("rejects odd flat item lists and defines __proto__ as data", () => {
    expect(() => deserialize('["obj2",0,["a"]]')).toThrow();
    const value = deserialize('["obj2",0,["__proto__",1,"a",2]]') as Record<string, unknown>;
    expect(Object.getOwnPropertyDescriptor(value, "__proto__")).toEqual({
      configurable: true,
      enumerable: true,
      value: 1,
      writable: true,
    });
    expect(Object.keys(value)).toEqual(["__proto__", "a"]);
  });

  it("keeps non-plain values out of the plain json form", () => {
    const decoded = deserialize(serialize({ when: new Date(0) })) as { when: unknown };
    expect(decoded.when).toBeInstanceOf(Date);
  });
});

import { cacheKeyFor } from "./routing/page-cache.ts";
import { matchSegments, parsePattern } from "./routing/route-pattern.ts";
import { createStaticHitCache } from "./server/static-cache.ts";

const hit = (size: number) => ({ body: new Uint8Array(size) });

describe("static hit cache order", () => {
  it("moves a re-stored entry to the newest position", () => {
    const cache = createStaticHitCache(25);
    cache.store("/a", hit(10));
    cache.store("/b", hit(10));
    cache.store("/a", hit(10));
    cache.store("/c", hit(10));
    expect(cache.get("/a")).toBeDefined();
    expect(cache.get("/b")).toBeUndefined();
    expect(cache.get("/c")).toBeDefined();
  });

  it("moves a touched entry to the newest position", () => {
    const cache = createStaticHitCache(25),
      a = hit(10);
    cache.store("/a", a);
    cache.store("/b", hit(10));
    cache.touch("/a", a);
    expect(cache.get("/a")).toBe(a);
    cache.store("/c", hit(10));
    expect(cache.get("/a")).toBe(a);
    expect(cache.get("/b")).toBeUndefined();
    expect(cache.get("/c")).toBeDefined();
  });
});

describe("page cache key query handling", () => {
  const declaration = { tags: [], ttlMs: 1000, varyHeaders: [], varyQuery: ["q"] };

  it("does not read query values out of a query-less path", () => {
    expect(cacheKeyFor("base", new Request("http://localhost/a&q=1"), declaration)).toBe("base\n0");
    expect(cacheKeyFor("base", new Request("http://localhost/a?q=1"), declaration)).toBe(
      "base\n1\n1:1",
    );
  });

  it("treats a missing query as no values for any vary name", () => {
    const odd = { ...declaration, varyQuery: ["Stryker was here!"] };
    expect(cacheKeyFor("base", new Request("http://localhost/a"), odd)).toBe("base\n0");
  });
});

describe("route param control characters", () => {
  it("rejects a param containing DEL", () => {
    expect(matchSegments(parsePattern("/x/[id]"), ["x", "a\u007Fb"])).toBeNull();
    expect(matchSegments(parsePattern("/x/[id]"), ["x", "ab"])).toEqual({ id: "ab" });
    expect(matchSegments(parsePattern("/x/[...rest]"), ["x", "a\u007F"])).toBeNull();
  });
});

describe("api url catch-all params", () => {
  it("names the param when a catch-all segment is not a scalar", () => {
    const path = "/api/files/[...path]",
      prepared = {
        route: { key: `GET ${path}`, method: "GET", path },
        segments: parseRouteSegments(path),
      };
    expect(() => buildUrl(prepared, { params: { path: [{}] } })).toThrow(
      'param "path" must be a string, number, boolean, or bigint',
    );
    expect(buildUrl(prepared, { params: { path: ["a", 1, true] } })).toBe("/api/files/a/1/true");
    expect(parseRouteSegments("/api/x[id]")).toEqual([
      { kind: "literal", value: "api" },
      { kind: "literal", value: "x[id]" },
    ]);
  });
});

describe("managed header memo", () => {
  it("keeps the managed set from the first use of a rules array", () => {
    const rule: { detach: string[]; headers: [string, string][]; pattern: string } = {
        detach: [],
        headers: [],
        pattern: "/only",
      },
      rules = [rule],
      first = applyStaticHeaders({
        csp: undefined,
        pathname: "/only",
        response: new Response("x", { headers: { "content-type": "text/html" } }),
        rules,
      });
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    rule.headers.push(["x-content-type-options", "custom"]);
    const second = applyStaticHeaders({
      csp: undefined,
      pathname: "/other",
      response: new Response("x", { headers: { "content-type": "text/html" } }),
      rules,
    });
    expect(second.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
