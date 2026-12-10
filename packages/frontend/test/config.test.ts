import { describe, expect, it } from "vite-plus/test";
import { defineConfig, resolveConfig } from "../src/config.ts";

describe("resolveConfig", () => {
  it("returns the defaults", () => {
    expect(resolveConfig()).toEqual({
      endpointsDir: "endpoints",
      feedsDir: "feeds",
      imagesDir: "images",
      islandsDir: "islands",
      lang: "en",
      outDir: "dist",
      publicDir: "public",
      routesDir: "routes",
      serverFile: "kamski.server.ts",
      title: "kamski app",
    });
  });
  it("merges partial config", () => {
    const config = resolveConfig({ lang: "ja", title: "私のサイト" });
    expect(config.lang).toBe("ja");
    expect(config.title).toBe("私のサイト");
    expect(config.routesDir).toBe("routes");
  });
  it("keeps client navigation off unless explicitly enabled", () => {
    expect(resolveConfig().clientNavigation).toBeUndefined();
    expect(resolveConfig({ clientNavigation: true }).clientNavigation).toBe(true);
    expect(resolveConfig({ clientNavigation: false }).clientNavigation).toBe(false);
  });
  it("keeps openapi generation off unless configured and validates its fields", () => {
    expect(resolveConfig().openapi).toBeUndefined();
    expect(resolveConfig({ openapi: { title: "API", version: "1" } }).openapi).toEqual({
      title: "API",
      version: "1",
    });
    expect(
      resolveConfig({ openapi: { file: "spec.json", title: "API", version: "1" } }).openapi?.file,
    ).toBe("spec.json");
    expect(() => resolveConfig({ openapi: { title: "", version: "1" } })).toThrow(
      "openapi.title must not be empty",
    );
    expect(() => resolveConfig({ openapi: { title: "API", version: "" } })).toThrow(
      "openapi.version must not be empty",
    );
    expect(() => resolveConfig({ openapi: { file: "", title: "API", version: "1" } })).toThrow(
      "openapi.file must be a relative path",
    );
    expect(() =>
      resolveConfig({ openapi: { file: "/abs.json", title: "API", version: "1" } }),
    ).toThrow("openapi.file must be a relative path");
  });
  it("rejects empty directory settings", () => {
    expect(() => resolveConfig({ routesDir: "../outside" })).toThrow(
      'must not contain ".." segments',
    );
    expect(() => resolveConfig({ routesDir: "a/../b" })).toThrow('must not contain ".." segments');
    expect(() => resolveConfig({ routesDir: "..foo/bar" })).not.toThrow();
    expect(() => resolveConfig({ routesDir: "" })).toThrow("must not be empty");
    expect(() => resolveConfig({ publicDir: "" })).toThrow("publicDir must not be empty");
  });
  it("rejects absolute directory settings", () => {
    expect(() => resolveConfig({ outDir: "/tmp/out" })).toThrow("must be a relative path");
  });
  it("validates feedsDir and imagesDir like the other directory settings", () => {
    expect(resolveConfig({ feedsDir: "rss" }).feedsDir).toBe("rss");
    expect(resolveConfig({ imagesDir: "assets-src" }).imagesDir).toBe("assets-src");
    expect(() => resolveConfig({ feedsDir: "" })).toThrow("feedsDir must not be empty");
    expect(() => resolveConfig({ feedsDir: "/abs" })).toThrow("feedsDir must be a relative path");
    expect(() => resolveConfig({ imagesDir: "" })).toThrow("imagesDir must not be empty");
    expect(() => resolveConfig({ imagesDir: "/abs" })).toThrow("imagesDir must be a relative path");
  });
  it("normalizes the site URL and rejects non-absolute or non-http(s) values", () => {
    expect(resolveConfig().site).toBeUndefined();
    expect(resolveConfig({ site: "https://example.com" }).site).toBe("https://example.com");
    expect(resolveConfig({ site: "https://example.com/" }).site).toBe("https://example.com");
    expect(resolveConfig({ site: "https://example.com/blog//" }).site).toBe(
      "https://example.com/blog",
    );
    expect(resolveConfig({ site: "http://localhost:8080" }).site).toBe("http://localhost:8080");
    expect(() => resolveConfig({ site: "example.com" })).toThrow(
      "site must be an absolute URL: example.com",
    );
    expect(() => resolveConfig({ site: "/relative" })).toThrow("site must be an absolute URL");
    expect(() => resolveConfig({ site: "ftp://example.com" })).toThrow(
      "site must be an http(s) URL: ftp://example.com",
    );
  });
  it("validates the image optimization settings", () => {
    expect(resolveConfig().images).toBeUndefined();
    expect(resolveConfig({ images: {} }).images).toEqual({});
    expect(resolveConfig({ images: { quality: 1, widths: [100] } }).images).toEqual({
      quality: 1,
      widths: [100],
    });
    expect(resolveConfig({ images: { quality: 100 } }).images?.quality).toBe(100);
    expect(resolveConfig({ images: { transformer: "tools/sharp.ts" } }).images?.transformer).toBe(
      "tools/sharp.ts",
    );
    expect(() => resolveConfig({ images: { widths: [0] } })).toThrow(
      "images.widths must be positive integers: 0",
    );
    expect(() => resolveConfig({ images: { widths: [-320] } })).toThrow(
      "images.widths must be positive integers",
    );
    expect(() => resolveConfig({ images: { widths: [320.5] } })).toThrow(
      "images.widths must be positive integers",
    );
    expect(() => resolveConfig({ images: { quality: 0 } })).toThrow(
      "images.quality must be an integer from 1 to 100: 0",
    );
    expect(() => resolveConfig({ images: { quality: 101 } })).toThrow(
      "images.quality must be an integer from 1 to 100",
    );
    expect(() => resolveConfig({ images: { quality: 50.5 } })).toThrow(
      "images.quality must be an integer from 1 to 100",
    );
    expect(() => resolveConfig({ images: { transformer: "" } })).toThrow(
      "images.transformer must be a relative path",
    );
    expect(() => resolveConfig({ images: { transformer: "/abs/sharp.ts" } })).toThrow(
      "images.transformer must be a relative path: /abs/sharp.ts",
    );
  });
  it("validates the backend settings like the other paths", () => {
    expect(resolveConfig({ endpointsDir: "api-endpoints" }).endpointsDir).toBe("api-endpoints");
    expect(resolveConfig({ serverFile: "server.ts" }).serverFile).toBe("server.ts");
    expect(() => resolveConfig({ endpointsDir: "" })).toThrow("endpointsDir must not be empty");
    expect(() => resolveConfig({ endpointsDir: "/abs" })).toThrow(
      "endpointsDir must be a relative path",
    );
    expect(() => resolveConfig({ serverFile: "" })).toThrow("serverFile must not be empty");
    expect(() => resolveConfig({ serverFile: "/abs/server.ts" })).toThrow(
      "serverFile must be a relative path",
    );
  });
});

describe("defineConfig", () => {
  it("is the identity helper used in kamski.config.ts", () => {
    expect(defineConfig({ title: "x" }).title).toBe("x");
    expect(defineConfig().title).toBe("kamski app");
  });
});

describe("resolveConfig cloudflare", () => {
  it("keeps cloudflare kv bindings off unless configured and validates their names", () => {
    expect(resolveConfig().cloudflare).toBeUndefined();
    expect(resolveConfig({ cloudflare: {} }).cloudflare).toEqual({});
    expect(
      resolveConfig({ cloudflare: { kvBindings: ["SESSIONS", "PAGE_CACHE"] } }).cloudflare,
    ).toEqual({ kvBindings: ["SESSIONS", "PAGE_CACHE"] });
    expect(() => resolveConfig({ cloudflare: { kvBindings: ["1BAD"] } })).toThrow(
      "cloudflare.kvBindings entries must be binding names",
    );
    expect(() => resolveConfig({ cloudflare: { kvBindings: ["has-dash"] } })).toThrow(
      "cloudflare.kvBindings entries must be binding names",
    );
    expect(() => resolveConfig({ cloudflare: { kvBindings: ["ASSETS"] } })).toThrow(
      "must not contain ASSETS",
    );
    expect(() => resolveConfig({ cloudflare: { kvBindings: ["A", "A"] } })).toThrow(
      "contains a duplicate: A",
    );
  });

  it("keeps cloudflare d1 bindings off unless configured and validates their names", () => {
    expect(
      resolveConfig({ cloudflare: { d1Bindings: ["DB"], kvBindings: ["SESSIONS"] } }).cloudflare,
    ).toEqual({ d1Bindings: ["DB"], kvBindings: ["SESSIONS"] });
    expect(() => resolveConfig({ cloudflare: { d1Bindings: ["1BAD"] } })).toThrow(
      "cloudflare.d1Bindings entries must be binding names",
    );
    expect(() => resolveConfig({ cloudflare: { d1Bindings: ["has-dash"] } })).toThrow(
      "cloudflare.d1Bindings entries must be binding names",
    );
    expect(() => resolveConfig({ cloudflare: { d1Bindings: ["ASSETS"] } })).toThrow(
      "cloudflare.d1Bindings must not contain ASSETS",
    );
    expect(() => resolveConfig({ cloudflare: { d1Bindings: ["DB", "DB"] } })).toThrow(
      "cloudflare.d1Bindings contains a duplicate: DB",
    );
    expect(() => resolveConfig({ cloudflare: { d1Bindings: ["DB"], kvBindings: ["DB"] } })).toThrow(
      "cloudflare.d1Bindings contains a name also declared in cloudflare.kvBindings: DB",
    );
  });
});
