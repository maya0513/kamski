import { describe, expect, it } from "vite-plus/test";
import { parseRouteSegments } from "./client/api-url.ts";
import { generateCspNonce } from "./routing/csp.ts";
import { parsePattern } from "./routing/route-pattern.ts";
import { assetCacheControl } from "./routing/security-headers.ts";
import { serialize } from "./serializer.ts";
import { createStaticHitCache } from "./server/static-cache.ts";

function hit(text: string): { body: Uint8Array } {
  return { body: new TextEncoder().encode(text) };
}

describe("serializer primitive encoding", () => {
  it("encodes primitives without the plain json wrapper", () => {
    expect(serialize("mina")).toBe('"mina"');
    expect(serialize(42)).toBe("42");
    expect(serialize(true)).toBe("true");
    expect(serialize(null)).toBe("null");
  });
});

describe("static hit cache entry limit", () => {
  it("keeps exactly maxEntries entries", () => {
    const cache = createStaticHitCache(1024, 2);
    cache.store("/a", hit("a"));
    cache.store("/b", hit("b"));
    expect(cache.get("/a")?.body).toEqual(new TextEncoder().encode("a"));
    expect(cache.get("/b")?.body).toEqual(new TextEncoder().encode("b"));
    cache.store("/c", hit("c"));
    expect(cache.get("/a")).toBeUndefined();
    expect(cache.get("/c")?.body).toEqual(new TextEncoder().encode("c"));
  });
});

describe("csp nonce shape", () => {
  it("always produces a 22 character url-safe nonce", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(generateCspNonce()).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    }
  });
});

describe("route pattern segment anchors", () => {
  it("rejects text around a bracketed segment as malformed", () => {
    for (const pattern of ["/x[name]", "/[name]x", "/x[...name]", "/[...name]x"]) {
      const segment = pattern.slice(1);
      expect(() => parsePattern(pattern)).toThrow(
        `route pattern segment "${segment}" is malformed: write [name] or [...name]`,
      );
    }
  });
});

describe("asset cache control anchors", () => {
  it("only matches whole asset paths", () => {
    expect(assetCacheControl("/xassets/shared-abc.js")).toBeUndefined();
    expect(assetCacheControl("/assets/item.jsx")).toBeUndefined();
    expect(assetCacheControl("/assets/shared-abc.jsx")).toBeUndefined();
    expect(assetCacheControl("/assets/shared-abc.js")).toBe("public, max-age=31536000, immutable");
  });
});

describe("api route segment anchors", () => {
  it("treats text around a rest segment as a literal segment", () => {
    expect(parseRouteSegments("/files/x[...name]")).toEqual([
      { kind: "literal", value: "files" },
      { kind: "literal", value: "x[...name]" },
    ]);
    expect(parseRouteSegments("/files/[...name]x")).toEqual([
      { kind: "literal", value: "files" },
      { kind: "literal", value: "[...name]x" },
    ]);
    expect(parseRouteSegments("/files/[...name]")).toEqual([
      { kind: "literal", value: "files" },
      { kind: "rest", name: "name" },
    ]);
  });
});
