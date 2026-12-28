import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { writeOutDirExtras, writeRenderedPages } from "./build/build-outputs.ts";
import { writeStaticHeadersFile } from "./build/headers-file.ts";
import { unusedMessageNotes } from "./build/i18n-messages.ts";
import { runWorkerPool } from "./build/image-pool.ts";
import { fetchRemoteImage } from "./build/image-remote.ts";
import { imageTransformerHash } from "./build/image-transformer-hash.ts";
import { runImageWorkerTask } from "./build/image-variants.ts";
import { writeOgImage } from "./build/og-output.ts";
import {
  declaredPluginModules,
  pluginReservedPaths,
  writePluginOutputs,
} from "./build/plugin-outputs.ts";
import { loadAppConfig } from "./build/prepare-build.ts";
import { collectBuildStylesheets, mergeStylesheets } from "./build/stylesheets.ts";
import { vitePluginDeclarationKey } from "./build/vite-plugins.ts";
import { scanWorkersVariants } from "./build/workers-variants.ts";
import { parseYaml } from "./build/yaml.ts";
import { appWith } from "./fixture.test-helpers.ts";
import { FAKE_TRANSFORMER } from "./image.test-helpers.ts";

function renderedRoute(path: string, alternates: unknown) {
  return {
    alternates,
    page: { bodyHtml: "<p>x</p>", islands: [] },
    path,
    title: "T",
  } as never;
}

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-edges-"));
}

describe("build output edge branches", () => {
  it("dedupes recorded header, og, and plugin outputs", async () => {
    const root = await tempRoot();
    const written = ["dist/_headers"];
    await writeStaticHeadersFile({
      outDir: join(root, "dist"),
      root,
      userSource: null,
      written,
    });
    expect(written).toEqual(["dist/_headers"]);
    const ogWritten = ["dist/og.png"];
    const path = await writeOgImage(
      {
        config: resolveConfig({ site: "https://example.com" }),
        outDir: join(root, "dist"),
        publicFiles: [],
        renderer: async () => new Uint8Array([1]),
        root,
        written: ogWritten,
      },
      { meta: { ogImage: true }, path: "/", title: "Home" },
    );
    expect(path).toBe("/og.png");
    expect(ogWritten).toEqual(["dist/og.png"]);
    const pluginWritten = ["dist/robots.txt"];
    await writePluginOutputs({
      outDir: join(root, "dist"),
      outputs: [{ content: "x", path: "/robots.txt", plugin: "p" }],
      root,
      written: pluginWritten,
    });
    expect(pluginWritten).toEqual(["dist/robots.txt"]);
  });

  it("reports unused messages without a default dictionary", async () => {
    const root = await tempRoot();
    await expect(
      unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] } }),
        dictionaries: { ja: { hello: "hi" } },
        root,
      }),
    ).resolves.toEqual([]);
    await expect(
      unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] } }),
        dictionaries: { en: { hello: "hi" } },
        root: join(root, "missing"),
      }),
    ).resolves.toEqual(['kamski i18n: message "hello" is defined but never used']);
  });

  it("rejects malformed image worker answers", async () => {
    const root = await appWith({
      "worker.mjs":
        "import { parentPort } from 'node:worker_threads'; parentPort.on('message', () => parentPort.postMessage({ ok: false }));",
    });
    await expect(
      runWorkerPool({
        tasks: [{}],
        workerCount: 1,
        workerUrl: new URL(`file://${root}/worker.mjs`),
      }),
    ).rejects.toThrow("malformed result");
  });
});

describe("build output edge branches 2", () => {
  it("rejects a redirect without a location", async () => {
    const server = await import("node:http").then(({ createServer }) =>
      createServer((_req, res) => {
        res.writeHead(302);
        res.end();
      }),
    );
    await new Promise<void>((resolvePromise) => {
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const address = server.address() as { port: number };
    try {
      await expect(
        fetchRemoteImage("hero", `http://127.0.0.1:${address.port}/hero.png`),
      ).rejects.toThrow("without a usable redirect");
    } finally {
      server.close();
    }
  });

  it("follows transformer imports through script extensions and bare exports", async () => {
    const root = await appWith({
      "helper.ts": "export const value = 1;\n",
      "transformer.ts":
        "import { value } from './helper.js';\nexport {};\nexport const out = value;\n",
    });
    await expect(imageTransformerHash(join(root, "transformer.ts"))).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
  });

  it("names variants for extensionless image files", async () => {
    const root = await appWith({ "transformer.ts": FAKE_TRANSFORMER });
    const result = await runImageWorkerTask({
      data: new TextEncoder().encode("100x50"),
      file: "hero",
      format: "png",
      formats: ["webp"],
      quality: 80,
      sourcePath: join(root, "hero"),
      stagingDir: root,
      transformerPath: join(root, "transformer.ts"),
      widths: [50],
    });
    expect(result.files).toContain("images/hero-50w.webp");
  });
});

describe("build output edge branches 3", () => {
  it("dedupes declared plugin modules and reserves the public index", () => {
    const config = resolveConfig({
      plugins: [
        {
          build: { module: "./plugin.ts" },
          name: "one",
          server: { module: "./plugin.ts" },
          vite: { module: "pkg-plugin" },
        },
        {
          build: { module: "./plugin.ts" },
          name: "two",
          server: { module: "pkg-plugin" },
          vite: { module: "pkg-plugin" },
        },
      ] as never,
    });
    expect(declaredPluginModules("/app", config)).toEqual({
      paths: ["/app/plugin.ts"],
      specifiers: ["pkg-plugin"],
    });
    expect(vitePluginDeclarationKey(config)).toContain('"options":null');
    const reserved = pluginReservedPaths({
      endpoints: [],
      feeds: [],
      healthPaths: [],
      openapiFile: undefined,
      pages: [],
      publicFiles: ["index.html"],
      site: undefined,
      writtenPaths: [],
    });
    expect(reserved.get("/")).toBe("the public file index.html");
  });

  it("loads an empty config module as defaults", async () => {
    const root = await appWith({ "kamski.config.ts": "export default {};\n" });
    await expect(loadAppConfig(root)).resolves.toMatchObject({ title: "kamski app" });
  });

  it("writes rendered alternates from href, path, and route fallbacks", async () => {
    const root = await tempRoot();
    const written: string[] = [];
    await writeRenderedPages({
      config: resolveConfig(),
      loaderSrc: undefined,
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      routes: [
        renderedRoute("/", [
          { href: "/", locale: "en" },
          { locale: "ja", path: "/ja" },
          { locale: "fr" },
        ]),
        renderedRoute("/ja", []),
      ],
      written,
    });
    expect(written).toContain("dist/index.html");
  });
});

describe("build output edge branches 4", () => {
  it("writes extras with image dedupe, sitemap fallbacks, and missing user headers", async () => {
    const root = await appWith({ "staging/images/hero.png": "png" });
    const written = ["dist/images/hero.png"];
    await writeOutDirExtras({
      declarations: { "/": { render: "static" } },
      feedOutputs: [],
      imageFiles: ["images/hero.png"],
      imageStagingDir: join(root, "staging"),
      outDir: join(root, "dist"),
      pagePaths: ["/"],
      publicFiles: ["_headers"],
      renderedRoutes: [
        {
          alternates: [{ href: "/", locale: "en" }, { locale: "ja" }],
          page: { bodyHtml: "", islands: [] },
          path: "/",
          title: "T",
        },
      ],
      root,
      site: "https://example.com",
      workDir: join(root, ".kamski"),
      written,
    });
    expect(written.filter((file) => file === "dist/images/hero.png")).toHaveLength(1);
    expect(written).toContain("dist/sitemap.xml");
  });

  it("merges stylesheets past missing and empty sources", async () => {
    const root = await appWith({ "empty.css": "  \n", "real.css": "body {}\n" });
    await expect(
      mergeStylesheets({
        sources: [join(root, "missing.css"), join(root, "empty.css")],
        target: join(root, "out.css"),
      }),
    ).resolves.toBe(false);
    const written: string[] = [];
    await expect(
      collectBuildStylesheets({
        clientCssFiles: [],
        outDir: join(root, "dist"),
        outDirName: "dist",
        publicFiles: ["assets/client.css"],
        root,
        serverCssFiles: [join(root, "empty.css")],
        written,
      }),
    ).resolves.toEqual([]);
  });

  it("returns no workers variants for a missing root", async () => {
    await expect(
      scanWorkersVariants({ config: resolveConfig(), root: "/nonexistent-kamski-root" }),
    ).resolves.toEqual([]);
  });
});

describe("build output edge branches 5", () => {
  it("parses yaml edge scalars and quoted keys", () => {
    expect(parseYaml(String.raw`title: "a\u0041\q"`, "x.yaml")).toEqual({ title: "aAq" });
    expect(parseYaml("\"a\": 1\n'b': 2", "x.yaml")).toEqual({ a: 1, b: 2 });
    expect(parseYaml('"a" x', "x.yaml")).toBe("a");
    expect(() => parseYaml('title: "abc\\', "x.yaml")).toThrow("not closed");
    expect(parseYaml("- # comment", "x.yaml")).toEqual(["# comment"]);
    expect(() => parseYaml("key:\n  foo\n   bar", "x.yaml")).toThrow("indentation does not match");
    expect(() => parseYaml("key:\n  foo\n  bar", "x.yaml")).toThrow("indentation does not match");
    expect(() => parseYaml("  a: 1\n b: 2", "x.yaml")).toThrow("indentation does not match");
  });
});
