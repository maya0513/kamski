import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import {
  ogImagePagePath,
  ogImagePath,
  renderOgImageSvg,
  resolveOgImageOptions,
} from "./render/og-image.ts";
import {
  createOgImageRenderer,
  requireOgImageRenderer,
  type ResvgModule,
} from "./render/og-png.ts";
import { ogImageResponse } from "./routing/og-route.ts";
import { createRouter } from "./routing/router.ts";
import {
  loadOgImageRenderer,
  readOgImageFonts,
  resolveOgImageResvgFiles,
} from "./server/og-image-node.ts";
import { createRuntimeApp, createRuntimeHandler } from "./routing/runtime.ts";
import { fakeEntry, noStatic, rendered } from "./runtime.test-helpers.ts";

describe("og image paths", () => {
  it("mirrors the page pathname under /og", () => {
    expect(ogImagePath("/")).toBe("/og.png");
    expect(ogImagePath("")).toBe("/og.png");
    expect(ogImagePath("/about")).toBe("/og/about.png");
    expect(ogImagePath("/ja/articles/x/")).toBe("/og/ja/articles/x.png");
    expect(ogImagePath("/a b/あ")).toBe("/og/a%20b/%E3%81%82.png");
  });

  it("recovers the page pathname and rejects other paths", () => {
    expect(ogImagePagePath("/og.png")).toBe("/");
    expect(ogImagePagePath("/og/about.png")).toBe("/about");
    expect(ogImagePagePath("/og/ja/articles/x.png")).toBe("/ja/articles/x");
    expect(ogImagePagePath("/og/%E3%81%82.png")).toBe("/あ");
    expect(ogImagePagePath("/other.png")).toBeNull();
    expect(ogImagePagePath("/og/about")).toBeNull();
    expect(ogImagePagePath("/og/.png")).toBeNull();
    expect(ogImagePagePath("/og/a//b.png")).toBeNull();
    expect(ogImagePagePath("/og/%zz.png")).toBeNull();
  });
});

describe("og image svg", () => {
  it("wraps wide characters by display width", () => {
    const svg = renderOgImageSvg({ title: "倒れたオークの年輪を数える物語の続きを読む" });
    const lines = [...svg.matchAll(/font-size="72"[^>]*>(?<line>[^<]*)</gu)].map(
      (match) => match.groups?.line,
    );
    expect(lines).toEqual(["倒れたオークの年輪を数える物", "語の続きを読む"]);
  });

  it("wraps words, descriptions, and the site line", () => {
    const svg = renderOgImageSvg({
      description: "A long description that keeps going past the width of one line here",
      site: "https://example.com",
      title: "Hello brave new world of share images today",
    });
    expect(svg).toContain("Hello brave new world of");
    expect(svg).toContain("example.com");
    expect(renderOgImageSvg({ title: "" })).toContain('font-size="72"');
    expect(renderOgImageSvg({ title: "😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀" })).toContain("😀");
  });
});

describe("resolveOgImageOptions", () => {
  it("resolves the declaration and lets a declared image win", () => {
    expect(resolveOgImageOptions("T", undefined, undefined)).toBeUndefined();
    expect(resolveOgImageOptions("T", {}, undefined)).toBeUndefined();
    expect(
      resolveOgImageOptions("T", { image: "/cover.png", ogImage: true }, undefined),
    ).toBeUndefined();
    expect(
      resolveOgImageOptions("T", { description: "D", ogImage: true }, "https://example.com"),
    ).toEqual({ description: "D", site: "https://example.com", title: "T" });
    expect(resolveOgImageOptions("T", { description: "D", ogImage: {} }, undefined)).toEqual({
      description: "D",
      site: undefined,
      title: "T",
    });
    expect(
      resolveOgImageOptions("T", { ogImage: { description: "OD", title: "OT" } }, undefined),
    ).toEqual({ description: "OD", site: undefined, title: "OT" });
  });
});

describe("ogImage config", () => {
  it("normalizes declared font paths", () => {
    expect(
      resolveConfig({ ogImage: { fonts: ["./fonts/a.ttf", "fonts/b.WOFF2"] } }).ogImage,
    ).toEqual({ fonts: ["fonts/a.ttf", "fonts/b.WOFF2"] });
  });

  it("rejects malformed declarations", () => {
    expect(() => resolveConfig({ ogImage: true as never })).toThrow("ogImage must be an object");
    expect(() => resolveConfig({ ogImage: { font: "a.ttf" } as never })).toThrow(
      'unknown key "ogImage.font"',
    );
    expect(() => resolveConfig({ ogImage: {} as never })).toThrow(
      "ogImage.fonts must be a non-empty array",
    );
    expect(() => resolveConfig({ ogImage: { fonts: [] } })).toThrow(
      "ogImage.fonts must be a non-empty array",
    );
    expect(() => resolveConfig({ ogImage: { fonts: ["a.woff"] } })).toThrow(
      "must name .ttf, .otf, .ttc, or .woff2 font files",
    );
    expect(() => resolveConfig({ ogImage: { fonts: ["a.ttf", "./a.ttf"] } })).toThrow(
      "ogImage.fonts contains a duplicate",
    );
    expect(() => resolveConfig({ ogImage: { fonts: ["/a.ttf"] } })).toThrow(
      "must be a relative path",
    );
  });
});

function fakeResvg(): { module: ResvgModule; inits: unknown[]; svgs: string[] } {
  const inits: unknown[] = [];
  const svgs: string[] = [];
  function FakeResvg(svg: string): { render(): { asPng(): Uint8Array } } {
    svgs.push(svg);
    return {
      render: (): { asPng(): Uint8Array } => ({
        asPng: () => new Uint8Array([137, 80, 78, 71]),
      }),
    };
  }
  return {
    inits,
    module: {
      Resvg: FakeResvg as unknown as ResvgModule["Resvg"],
      initWasm: async (input: unknown) => {
        inits.push(input);
      },
    },
    svgs,
  };
}

describe("createOgImageRenderer", () => {
  it("initializes the wasm module once and renders with declared fonts only", async () => {
    const fake = fakeResvg();
    const fonts = [new Uint8Array([1])];
    const first = createOgImageRenderer({ fonts, resvg: fake.module, wasm: "wasm" });
    const second = createOgImageRenderer({ fonts, resvg: fake.module, wasm: "wasm" });
    await expect(first({ title: "One" })).resolves.toEqual(new Uint8Array([137, 80, 78, 71]));
    await second({ title: "Two" });
    expect(fake.inits).toEqual(["wasm"]);
    expect(fake.svgs[0]).toContain("One");
  });

  it("requires declared fonts and a renderer", () => {
    const fake = fakeResvg();
    expect(() => createOgImageRenderer({ fonts: [], resvg: fake.module, wasm: null })).toThrow(
      "at least one font file must be declared",
    );
    expect(() => requireOgImageRenderer(undefined, "/x")).toThrow(
      "page /x declares meta.ogImage, so kamski.config.ts must declare ogImage.fonts",
    );
    const renderer = createOgImageRenderer({
      fonts: [new Uint8Array([1])],
      resvg: fake.module,
      wasm: null,
    });
    expect(requireOgImageRenderer(renderer, "/x")).toBe(renderer);
  });
});

describe("og image node loader", () => {
  it("renders a PNG with the declared font files", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-og-"));
    await writeFile(join(root, "font.ttf"), "not a real font");
    const config = resolveConfig({ ogImage: { fonts: ["font.ttf"] } });
    const renderer = await loadOgImageRenderer(root, config);
    const png = await renderer?.({ title: "Hello" });
    expect(png?.subarray(0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    const view = new DataView(png?.buffer as ArrayBuffer, png?.byteOffset, png?.byteLength);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
  });

  it("serves the cached PNG across renderer instances and re-renders invalid entries", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-og-"));
    await mkdir(join(root, "node_modules"), { recursive: true });
    await writeFile(join(root, "font.ttf"), "not a real font");
    const config = resolveConfig({ ogImage: { fonts: ["font.ttf"] } });
    const first = await loadOgImageRenderer(root, config);
    const png = await first?.({ title: "Hello" });
    const cacheDir = join(root, "node_modules", ".cache", "kamski", "og");
    const entries = await readdir(cacheDir);
    expect(entries).toHaveLength(1);
    const cachePath = join(cacheDir, entries[0] as string);
    const sentinel = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9]);
    await writeFile(cachePath, sentinel);
    await expect(first?.({ title: "Hello" })).resolves.toEqual(png);
    const second = await loadOgImageRenderer(root, config);
    await expect(second?.({ title: "Hello" })).resolves.toEqual(sentinel);
    await writeFile(cachePath, "not a png");
    const third = await loadOgImageRenderer(root, config);
    const rerendered = await third?.({ title: "Hello" });
    expect(rerendered).toEqual(png);
    await writeFile(join(root, "font.ttf"), "another font");
    const fourth = await loadOgImageRenderer(root, config);
    await expect(fourth?.({ title: "Hello" })).resolves.toEqual(png);
    expect(await readdir(cacheDir)).toHaveLength(2);
  });

  it("renders when the cache directory cannot be written", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-og-"));
    await mkdir(join(root, "node_modules", ".cache"), { recursive: true });
    await writeFile(join(root, "node_modules", ".cache", "kamski"), "blocking file");
    await writeFile(join(root, "font.ttf"), "not a real font");
    const config = resolveConfig({ ogImage: { fonts: ["font.ttf"] } });
    const renderer = await loadOgImageRenderer(root, config);
    const png = await renderer?.({ title: "Hello" });
    expect(png?.subarray(0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  });

  it("names the missing declaration, font file, and optional dependency", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-og-"));
    await expect(loadOgImageRenderer(root, resolveConfig())).resolves.toBeUndefined();
    await expect(readOgImageFonts(root, resolveConfig())).resolves.toBeUndefined();
    await expect(
      readOgImageFonts(root, resolveConfig({ ogImage: { fonts: ["missing.ttf"] } })),
    ).rejects.toThrow("the declared font file missing.ttf cannot be read");
    expect(resolveOgImageResvgFiles().wasmPath).toContain("index_bg.wasm");
    expect(() =>
      resolveOgImageResvgFiles(() => {
        throw new Error("missing");
      }),
    ).toThrow("requires the optional dependency @resvg/resvg-wasm");
  });
});

async function pngRenderer(): Promise<Uint8Array> {
  await Promise.resolve();
  return new Uint8Array([137, 80, 78, 71]);
}

async function* streamBody(): AsyncGenerator<string, never[], undefined> {
  yield "<p>x</p>";
  return [];
}

describe("ogImageResponse", () => {
  const pages = createRouter([
    { pattern: "/", value: "/" },
    { pattern: "/post", value: "/post" },
    { pattern: "/plain", value: "/plain" },
  ]);

  function args(pathname: string, overrides: Record<string, unknown> = {}) {
    return {
      config: resolveConfig({ site: "https://example.com" }),
      pages,
      pathname,
      renderPage: async (match: { pattern: string }) => {
        await Promise.resolve();
        return match.pattern === "/post"
          ? { ...rendered("Post", "body"), meta: { description: "D", ogImage: true as const } }
          : rendered("Plain", "body");
      },
      renderer: pngRenderer,
      request: new Request(`https://example.com${pathname}`),
      ...overrides,
    };
  }

  it("renders the declared share image as PNG", async () => {
    const response = await ogImageResponse(args("/og/post.png"));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/png");
    expect(response?.headers.get("cache-control")).toBe("public, max-age=3600");
    await expect(response?.arrayBuffer()).resolves.toHaveProperty("byteLength", 4);
  });

  it("falls through for other paths, pages, and outcomes", async () => {
    await expect(ogImageResponse(args("/post"))).resolves.toBeNull();
    await expect(ogImageResponse(args("/og/plain.png"))).resolves.toBeNull();
    await expect(ogImageResponse(args("/og/missing.png"))).resolves.toBeNull();
    await expect(
      ogImageResponse(
        args("/og/post.png", {
          renderPage: async () => {
            await Promise.resolve();
            return { redirect: { status: 302, url: "/plain" } };
          },
        }),
      ),
    ).resolves.toBeNull();
    const prefixed = resolveConfig({
      i18n: { locales: ["en", "ja"], prefixDefaultLocale: true },
      lang: "en",
    });
    await expect(ogImageResponse(args("/og/post.png", { config: prefixed }))).resolves.toBeNull();
  });

  it("renders from a streamed outcome and names a missing renderer", async () => {
    const streamed = await ogImageResponse(
      args("/og/post.png", {
        renderPage: async () => {
          await Promise.resolve();
          return {
            stream: {
              body: streamBody(),
              meta: { ogImage: true as const },
              title: "Streamed",
            },
          };
        },
      }),
    );
    expect(streamed?.status).toBe(200);
    await expect(ogImageResponse(args("/og/post.png", { renderer: undefined }))).rejects.toThrow(
      "must declare ogImage.fonts",
    );
  });
});

describe("runtime og image route", () => {
  it("answers the generated route through the runtime handler", async () => {
    const app = createRuntimeApp({
      config: resolveConfig({ site: "https://example.com" }),
      entry: fakeEntry({
        renderRuntimeRoute: async () => {
          await Promise.resolve();
          return { ...rendered("Post", "body"), meta: { ogImage: true as const } };
        },
      }),
      hasError: false,
      hasNotfound: false,
      ogImageRenderer: pngRenderer,
      pages: ["/post"],
    });
    const handler = createRuntimeHandler(app, noStatic);
    const response = await handler(new Request("https://example.com/og/post.png"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const page = await handler(new Request("https://example.com/post"));
    expect(await page.text()).toContain('content="https://example.com/og/post.png"');
  });
});
