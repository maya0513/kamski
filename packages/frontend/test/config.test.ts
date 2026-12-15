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
      serverDir: "server",
      contentFile: "kamski.content.ts",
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
  it("keeps swap navigation off unless explicitly enabled", () => {
    expect(resolveConfig().swapNavigation).toBeUndefined();
    expect(resolveConfig({ swapNavigation: true }).swapNavigation).toBe(true);
    expect(resolveConfig({ swapNavigation: false }).swapNavigation).toBe(false);
    expect(() => resolveConfig({ clientNavigation: true } as never)).toThrow(
      'unknown key "clientNavigation": known keys are',
    );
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
      "openapi.title must be a non-empty string",
    );
    expect(() => resolveConfig({ openapi: { title: "API", version: "" } })).toThrow(
      "openapi.version must be a non-empty string",
    );
    expect(() => resolveConfig({ openapi: { file: "", title: "API", version: "1" } })).toThrow(
      "openapi.file must not be empty",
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
      'site must be an absolute URL such as "https://example.com"',
    );
    expect(() => resolveConfig({ site: "/relative" })).toThrow("site must be an absolute URL");
    expect(() => resolveConfig({ site: "ftp://example.com" })).toThrow(
      'site must be an http(s) URL such as "https://example.com"',
    );
    expect(() => resolveConfig({ site: "https://user:secret-value@example.com" })).toThrow(
      /^kamski config: site must not contain credentials, query, or fragment$/u,
    );
  });
});

describe("resolveConfig images", () => {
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
      "images.transformer must not be empty",
    );
    expect(() => resolveConfig({ images: { transformer: "/abs/sharp.ts" } })).toThrow(
      "images.transformer must be a relative path: /abs/sharp.ts",
    );
  });
  it("validates the image formats declaration", () => {
    expect(resolveConfig({ images: { formats: ["avif", "webp"] } }).images?.formats).toEqual([
      "avif",
      "webp",
    ]);
    expect(resolveConfig({ images: { formats: [] } }).images?.formats).toEqual([]);
    expect(() =>
      resolveConfig({ images: { formats: "avif" as unknown as ("avif" | "webp")[] } }),
    ).toThrow("images.formats must be an array");
    expect(() =>
      resolveConfig({ images: { formats: ["png"] as unknown as ("avif" | "webp")[] } }),
    ).toThrow('images.formats entries must be "avif" or "webp": png');
    expect(() => resolveConfig({ images: { formats: ["avif", "avif"] } })).toThrow(
      "images.formats must not repeat a format: avif",
    );
    expect(
      resolveConfig({ images: { remote: { "hero.jpg": "https://cdn.example/hero.jpg" } } }).images
        ?.remote,
    ).toEqual({ "hero.jpg": "https://cdn.example/hero.jpg" });
    expect(() =>
      resolveConfig({ images: { remote: { "../hero.jpg": "https://cdn.example/hero.jpg" } } }),
    ).toThrow("images.remote keys must be relative image paths");
    expect(() =>
      resolveConfig({ images: { remote: { "hero.jpg": "http://cdn.example/hero.jpg" } } }),
    ).toThrow("must use https");
    expect(() =>
      resolveConfig({ images: { remote: { "hero.jpg": "https://user:pw@cdn.example/hero.jpg" } } }),
    ).toThrow("must not contain credentials or a fragment");
    expect(() => resolveConfig({ images: { remote: { "hero.jpg": "not a url" } } })).toThrow(
      "must be an absolute URL",
    );
    expect(() =>
      resolveConfig({ images: { remote: { "hero.jpg": 42 as unknown as string } } }),
    ).toThrow("must be a URL string");
  });
  it("validates the backend settings like the other paths", () => {
    expect(resolveConfig({ endpointsDir: "api-endpoints" }).endpointsDir).toBe("api-endpoints");
    expect(resolveConfig({ serverFile: "server.ts" }).serverFile).toBe("server.ts");
    expect(resolveConfig({ contentFile: "content.ts" }).contentFile).toBe("content.ts");
    expect(() => resolveConfig({ contentFile: "" })).toThrow("contentFile must not be empty");
    expect(() => resolveConfig({ contentFile: "/abs/content.ts" })).toThrow(
      "contentFile must be a relative path",
    );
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

describe("resolveConfig serverDir", () => {
  it("validates serverDir like the other directory settings", () => {
    expect(resolveConfig({ serverDir: "private" }).serverDir).toBe("private");
    expect(resolveConfig({ serverDir: "./server/" }).serverDir).toBe("server");
    expect(() => resolveConfig({ serverDir: "" })).toThrow("serverDir must not be empty");
    expect(() => resolveConfig({ serverDir: "/abs" })).toThrow("serverDir must be a relative path");
    expect(() => resolveConfig({ serverDir: "routes" })).toThrow("must not overlap");
    expect(() => resolveConfig({ serverDir: "routes/server" })).toThrow("must not overlap");
    expect(() => resolveConfig({ routesDir: "server/routes" })).toThrow("must not overlap");
    expect(() => resolveConfig({ serverDir: ".kamski/server" })).toThrow(
      "serverDir must not be inside .kamski",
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
      resolveConfig({ cloudflare: { kvBindings: ["CACHE", "PAGE_CACHE"] } }).cloudflare,
    ).toEqual({ kvBindings: ["CACHE", "PAGE_CACHE"] });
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
    expect(() => resolveConfig({ cloudflare: { kvBindings: ["__proto__"] } })).toThrow(
      "must not contain __proto__",
    );
  });

  it("keeps cloudflare d1 bindings off unless configured and validates their names", () => {
    expect(
      resolveConfig({ cloudflare: { d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"] } }).cloudflare,
    ).toEqual({ d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"] });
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
      "cloudflare.d1Bindings contains a name also declared in another cloudflare binding list: DB",
    );
  });

  it("validates queue bindings and cron triggers", () => {
    expect(
      resolveConfig({ cloudflare: { crons: ["0  * * * *"], queueBindings: ["JOBS"] } }).cloudflare,
    ).toEqual({ crons: ["0 * * * *"], queueBindings: ["JOBS"] });
    expect(resolveConfig({ cloudflare: { r2Bindings: ["FILES"] } }).cloudflare).toEqual({
      r2Bindings: ["FILES"],
    });
    expect(() => resolveConfig({ cloudflare: { queueBindings: ["1BAD"] } })).toThrow(
      "cloudflare.queueBindings entries must be binding names",
    );
    expect(() =>
      resolveConfig({ cloudflare: { queueBindings: ["DB"], r2Bindings: ["DB"] } }),
    ).toThrow("also declared in another cloudflare binding list: DB");
    expect(() => resolveConfig({ cloudflare: { crons: "0 * * * *" } } as never)).toThrow(
      "cloudflare.crons must be an array",
    );
    expect(() => resolveConfig({ cloudflare: { crons: ["bad"] } })).toThrow(
      "cloudflare.crons entry is invalid",
    );
    expect(() => resolveConfig({ cloudflare: { crons: [123] } } as never)).toThrow(
      "cloudflare.crons entry is invalid: cron expression must be a string",
    );
    expect(() => resolveConfig({ cloudflare: { crons: ["0 * * * *", "0 * * * *"] } })).toThrow(
      "cloudflare.crons contains a duplicate",
    );
  });
});

describe("resolveConfig strict validation", () => {
  it("rejects unknown keys at every level", () => {
    expect(() => resolveConfig({ titel: "typo" } as never)).toThrow(
      'unknown key "titel": known keys are routesDir',
    );
    expect(() => resolveConfig({ images: { width: [100] } } as never)).toThrow(
      'unknown key "images.width": known keys are widths, quality, transformer',
    );
    expect(() =>
      resolveConfig({ openapi: { title: "A", version: "1", path: "x" } } as never),
    ).toThrow('unknown key "openapi.path": known keys are title, version, file');
    expect(() => resolveConfig({ cloudflare: { kv: [] } } as never)).toThrow(
      'unknown key "cloudflare.kv": known keys are',
    );
  });
  it("rejects a config that is not an object", () => {
    expect(() => resolveConfig("nope" as never)).toThrow("config must be an object");
    expect(() => resolveConfig(null as never)).toThrow("config must be an object");
    expect(() => resolveConfig([] as never)).toThrow("config must be an object");
  });
  it("validates title, lang, and swapNavigation types", () => {
    expect(() => resolveConfig({ title: "" })).toThrow("title must be a non-empty string");
    expect(() => resolveConfig({ title: 42 } as never)).toThrow("title must be a non-empty string");
    expect(() => resolveConfig({ lang: "" })).toThrow("lang must be a non-empty string");
    expect(() => resolveConfig({ lang: null } as never)).toThrow("lang must be a non-empty string");
    expect(() => resolveConfig({ swapNavigation: "yes" } as never)).toThrow(
      "swapNavigation must be a boolean",
    );
    expect(() => resolveConfig({ site: 42 } as never)).toThrow("site must be an absolute URL");
  });
  it("validates nested object and array types", () => {
    expect(() => resolveConfig({ images: "x" } as never)).toThrow("images must be an object");
    expect(() => resolveConfig({ images: { widths: 100 } } as never)).toThrow(
      "images.widths must be an array",
    );
    expect(() => resolveConfig({ images: { widths: "100" } } as never)).toThrow(
      "images.widths must be an array",
    );
    expect(() => resolveConfig({ openapi: "x" } as never)).toThrow("openapi must be an object");
    expect(() => resolveConfig({ openapi: { title: 1, version: "1" } } as never)).toThrow(
      "openapi.title must be a non-empty string",
    );
    expect(() => resolveConfig({ cloudflare: [] } as never)).toThrow(
      "cloudflare must be an object",
    );
    expect(() => resolveConfig({ cloudflare: { kvBindings: "PAGE_CACHE" } } as never)).toThrow(
      "cloudflare.kvBindings must be an array",
    );
    expect(() => resolveConfig({ cloudflare: { d1Bindings: "DB" } } as never)).toThrow(
      "cloudflare.d1Bindings must be an array",
    );
    expect(() => resolveConfig({ cloudflare: { kvBindings: [42] } } as never)).toThrow(
      "cloudflare.kvBindings entries must be binding names",
    );
  });
  it("applies relative-path validation to transformer and openapi file", () => {
    expect(() => resolveConfig({ images: { transformer: "../outside.ts" } })).toThrow(
      'images.transformer must not contain ".." segments',
    );
    expect(() =>
      resolveConfig({ openapi: { file: "../outside.json", title: "A", version: "1" } }),
    ).toThrow('openapi.file must not contain ".." segments');
    expect(() => resolveConfig({ images: { transformer: 42 } } as never)).toThrow(
      "images.transformer must be a string",
    );
    expect(() => resolveConfig({ routesDir: 42 } as never)).toThrow("routesDir must be a string");
  });
  it("normalizes directory and file paths", () => {
    const config = resolveConfig({
      islandsDir: "./islands/",
      routesDir: "./src//routes/",
      serverFile: "./kamski.server.ts",
      images: { transformer: "./tools//sharp.ts" },
      openapi: { file: "./spec/openapi.json", title: "A", version: "1" },
    });
    expect(config.islandsDir).toBe("islands");
    expect(config.routesDir).toBe("src/routes");
    expect(config.serverFile).toBe("kamski.server.ts");
    expect(config.images?.transformer).toBe("tools/sharp.ts");
    expect(config.openapi?.file).toBe("spec/openapi.json");
    expect(() => resolveConfig({ islandsDir: "./" })).toThrow("islandsDir must not be empty");
    expect(() => resolveConfig({ islandsDir: "." })).toThrow("islandsDir must not be empty");
  });
  it("does not mutate the caller's nested objects", () => {
    const images = { transformer: "./tools/sharp.ts" };
    resolveConfig({ images });
    expect(images.transformer).toBe("./tools/sharp.ts");
  });
});

describe("trustedClientIpHeader config", () => {
  it("normalizes the declared header name to lowercase", () => {
    expect(resolveConfig({ trustedClientIpHeader: "CF-Connecting-IP" }).trustedClientIpHeader).toBe(
      "cf-connecting-ip",
    );
    expect(resolveConfig().trustedClientIpHeader).toBeUndefined();
  });

  it("rejects values outside a header name", () => {
    expect(() => resolveConfig({ trustedClientIpHeader: "bad header" })).toThrow(
      "trustedClientIpHeader must be a header name",
    );
    expect(() => resolveConfig({ trustedClientIpHeader: 42 } as never)).toThrow(
      "trustedClientIpHeader must be a header name",
    );
  });
});
