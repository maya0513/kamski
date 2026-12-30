import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { writeOgImage } from "./build/og-output.ts";
import { writePwaFiles } from "./build/pwa-output.ts";
import { fetchRemoteImage } from "./build/image-remote.ts";
import { analyzeBundle, bundleImports, formatBundleReport } from "./build/bundle-report.ts";

async function pngRenderer(): Promise<Uint8Array> {
  await Promise.resolve();
  return new Uint8Array([137, 80, 78, 71]);
}

const pwa = {
  backgroundColor: "#ffffff",
  icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
  name: "Notes",
  offline: "/offline",
  themeColor: "#111111",
};

describe("pwa and og build outputs", () => {
  it("writes og images only for declared pages without an image", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-og-"));
    const config = resolveConfig({ site: "https://example.com" });
    const written: string[] = [];
    const args = {
      config,
      outDir: join(root, "dist"),
      publicFiles: [],
      renderer: pngRenderer,
      root,
      written,
    };
    await expect(
      writeOgImage(args, { meta: undefined, path: "/", title: "Home" }),
    ).resolves.toBeUndefined();
    await expect(
      writeOgImage(args, {
        meta: { image: "/cover.png", ogImage: true },
        path: "/",
        title: "Home",
      }),
    ).resolves.toBeUndefined();
    await expect(
      writeOgImage(args, {
        meta: { description: "Desc", ogImage: true },
        path: "/",
        title: "Home",
      }),
    ).resolves.toBe("/og.png");
    await expect(
      writeOgImage(args, {
        meta: { ogImage: { title: "Custom" } },
        path: "/posts/hello",
        title: "Hello",
      }),
    ).resolves.toBe("/og/posts/hello.png");
    expect(written).toContain("dist/og.png");
    expect(written).toContain("dist/og/posts/hello.png");
    await expect(
      writeOgImage(
        { ...args, publicFiles: ["og.png"] },
        {
          meta: { ogImage: true },
          path: "/",
          title: "Home",
        },
      ),
    ).rejects.toThrow("public file og.png is served at /og.png");
    await expect(
      writeOgImage(
        { ...args, renderer: undefined },
        {
          meta: { ogImage: true },
          path: "/",
          title: "Home",
        },
      ),
    ).rejects.toThrow("must declare ogImage.fonts");
  });
});

describe("remote image failures", () => {
  it("names network, size, and empty failures without the query", async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => {
        throw new TypeError("down");
      }) as never;
      await expect(
        fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg?token=secret"),
      ).rejects.toThrow("could not be fetched from https://cdn.example");
      globalThis.fetch = vi.fn(
        async () => new Response("x", { headers: { "content-length": String(26 * 1024 * 1024) } }),
      ) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "over the",
      );
      globalThis.fetch = vi.fn(async () => new Response(new Uint8Array(0))) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "empty body",
      );
      globalThis.fetch = vi.fn(async () => new Response(new Uint8Array(26 * 1024 * 1024))) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "over the",
      );
      globalThis.fetch = vi.fn(async () => new Response(null)) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "empty body",
      );
      const answers = [
        new Response(null, { headers: { location: "/moved.jpg" }, status: 302 }),
        new Response(new Uint8Array([1, 2, 3])),
      ];
      globalThis.fetch = vi.fn(async () => answers.shift()) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).resolves.toEqual(
        new Uint8Array([1, 2, 3]),
      );
      globalThis.fetch = vi.fn(
        async () =>
          new Response(null, {
            headers: { location: "http://169.254.169.254/latest/meta-data" },
            status: 302,
          }),
      ) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "must be fetched over https",
      );
      globalThis.fetch = vi.fn(
        async () => new Response(null, { headers: { location: "/again.jpg" }, status: 302 }),
      ) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "without a usable redirect",
      );
      globalThis.fetch = vi.fn(async () => new Response(null, { status: 302 })) as never;
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "without a usable redirect",
      );
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("bundle report edges", () => {
  it("extracts imports and formats an empty report", () => {
    expect(
      bundleImports('import "./a.js"; export * from "./b.js"; import("https://x/y.js")'),
    ).toEqual(["./a.js", "./b.js"]);
    expect(
      formatBundleReport({ files: [], totalBytes: 0, totalGzipBytes: 0 }).join("\n"),
    ).toContain("no JavaScript");
  });
});

import { writeRenderedPages } from "./build/build-outputs.ts";
import { clientModuleSource } from "./build/client-module.ts";
import { applyDraftAndSearch, contentModuleSource } from "./build/content-module.ts";
import { readImageCache } from "./build/image-cache.ts";

describe("stage 6 build branches", () => {
  it("renders pages with and without og image and pwa", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-pages-"));
    await writeFile(join(root, "font.ttf"), "not a real font");
    const page = { bodyHtml: "<main>x</main>", islands: [] };
    const written: string[] = [];
    await writeRenderedPages({
      config: resolveConfig({
        ogImage: { fonts: ["font.ttf"] },
        pwa,
        site: "https://example.com",
      }),
      loaderSrc: "/assets/client.js",
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      routes: [
        {
          alternates: [],
          locale: "en",
          meta: { description: "D", ogImage: true },
          navigation: "document",
          page,
          path: "/",
          title: "Home",
        },
        {
          alternates: [],
          locale: "en",
          meta: undefined,
          navigation: "document",
          page,
          path: "/plain",
          title: "Plain",
        },
      ] as never,
      written,
    });
    const home = await readFile(join(root, "dist", "index.html"), "utf8");
    expect(home).toContain("https://example.com/og.png");
    expect(home).toContain('rel="manifest"');
    await writeRenderedPages({
      config: resolveConfig(),
      loaderSrc: undefined,
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      routes: [
        {
          alternates: [],
          locale: "en",
          meta: { description: "D" },
          navigation: "document",
          page,
          path: "/plain",
          title: "Plain",
        },
      ] as never,
      written,
    });
  });

  it("marks socket endpoints in the generated client", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/echo.ts",
          declaration: {
            auth: { kind: "public" },
            body: { description: null, kind: "none" },
            cors: null,
            errors: [],
            idempotency: null,
            input: { headers: null, params: null, query: null },
            invalidates: { kind: "none", templates: [] },
            method: "GET",
            output: { kind: "socket" },
            path: "/api/echo",
            rateLimits: [],
            responseHeaders: {},
            status: 101,
            formResponse: null,
            transport: ["fetch"],
            webhook: null,
          },
        },
      ],
    });
    expect(source).toContain("socket: true");
  });

  it("validates draft and search declarations directly", () => {
    const collected = {
      definition: { search: ["body"], type: "data" },
      entries: [{ data: { title: "x" }, id: "a" }],
      name: "items",
    };
    expect(() => {
      applyDraftAndSearch(collected as never, false);
    }).toThrow("belongs to content");
    const ok = {
      definition: { draft: "draft", search: ["title"], type: "content" },
      entries: [
        { data: { draft: true, title: "x" }, id: "a" },
        { data: { draft: false, title: "y" }, id: "b" },
      ],
      name: "posts",
    };
    applyDraftAndSearch(ok as never, false);
    expect(ok.entries).toHaveLength(1);
  });

  it("rejects image cache metadata with bad variants", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-cache-"));
    await mkdir(join(root, "key"), { recursive: true });
    await writeFile(
      join(root, "key", "meta.json"),
      JSON.stringify({
        entry: { height: 1, variants: ["bad"], width: 1 },
        files: ["images/a.png"],
      }),
    );
    await expect(readImageCache(root, "key")).resolves.toBeNull();
    await writeFile(
      join(root, "key", "meta.json"),
      JSON.stringify({
        entry: {
          height: 1,
          variants: [{ format: "gif", src: "/images/a.gif", width: 1 }],
          width: 1,
        },
        files: ["images/a.gif"],
      }),
    );
    await expect(readImageCache(root, "key")).resolves.toBeNull();
  });
});

import { errorResponse } from "./dev/dev-render.ts";

describe("stage 6 branch edges", () => {
  it("sorts equal gzip sizes by path and handles empty search fields", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-bundle-"));
    await writeFile(join(root, "b.js"), "export const b = 1;\n");
    await writeFile(join(root, "a.js"), "export const a = 1;\n");
    const report = await analyzeBundle(root);
    expect(report.files.map((file) => file.path)).toEqual(["a.js", "b.js"]);
    expect(contentModuleSource({ content: null, searchFields: {} })).toContain("searchCollection");
    expect(contentModuleSource({ content: {}, searchFields: { posts: ["title"] } })).toContain(
      "searchFields",
    );
  });

  it("rejects a non-error fetch failure and writes og without description", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      const failure: unknown = "down";
      throw failure;
    }) as never;
    try {
      await expect(fetchRemoteImage("hero.jpg", "https://cdn.example/hero.jpg")).rejects.toThrow(
        "network error",
      );
    } finally {
      globalThis.fetch = original;
    }
    const root = await mkdtemp(join(tmpdir(), "kamski-og2-"));
    const written: string[] = [];
    await writeOgImage(
      {
        config: resolveConfig(),
        outDir: join(root, "dist"),
        publicFiles: [],
        renderer: pngRenderer,
        root,
        written,
      },
      {
        meta: { ogImage: { description: "Only" } },
        path: "/x",
        title: "X",
      },
    );
    await mkdir(join(root, "dist"), { recursive: true });
    await writeFile(join(root, "dist", "icon.svg"), "<svg />");
    await writePwaFiles({
      config: resolveConfig({
        pwa: {
          backgroundColor: pwa.backgroundColor,
          icons: pwa.icons,
          name: pwa.name,
          themeColor: pwa.themeColor,
        },
      }),
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      written,
    });
  });

  it("answers dev errors with and without an error page", async () => {
    const state = {
      hasError: false,
      hasNotfound: false,
      module: {},
    };
    const plain = await errorResponse({
      error: new Error("boom"),
      loaderSrc: "/assets/client.js",
      pathname: "/x",
      state: state as never,
    });
    expect(plain.status).toBe(500);
    const withPage = {
      hasError: true,
      hasNotfound: false,
      module: {
        renderRoute: async () => ({ skipped: true }),
      },
    };
    const fallback = await errorResponse({
      accept: "text/html",
      error: new Error("boom"),
      loaderSrc: "/assets/client.js",
      pathname: "/x",
      state: withPage as never,
    });
    expect(await fallback.text()).toContain("Page error");
  });
});
