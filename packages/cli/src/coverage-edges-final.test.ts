import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { islandFileHasDefaultExport } from "./build/build-helpers.ts";
import { buildApp } from "./build/build.ts";
import { clientModuleSource } from "./build/client-module.ts";
import { applyDraftAndSearch } from "./build/content-module.ts";
import { assertNoOrphanEndpointDeclarations } from "./build/endpoint-orphans.ts";
import { generateImages } from "./build/image-generation.ts";
import { imageTransformerHash } from "./build/image-transformer-hash.ts";
import { listBundleFiles } from "./build/server-bundle.ts";
import { serverEntrySource } from "./build/server-entry.ts";
import { collectBuildStylesheets, mergeStylesheets } from "./build/stylesheets.ts";
import { main } from "./cli/cli.ts";
import { writeCloudflareOutput } from "./server/cloudflare-files.ts";
import { appWith, copyFixture } from "./fixture.test-helpers.ts";

const execFileAsync = promisify(execFile);

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-final-edges-"));
}

describe("final build edge branches", () => {
  it("rejects unparsable islands, array object fields, and unknown search fields", () => {
    expect(islandFileHasDefaultExport("export default function (")).toBe(false);
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/upload.ts",
          declaration: {
            auth: { kind: "public" },
            body: {
              description: {
                kind: "object",
                shape: { tags: { item: { kind: "object" }, kind: "array" } },
              },
              kind: "multipart",
            },
            cors: null,
            errors: [],
            idempotency: null,
            input: { headers: null, params: null, query: null },
            method: "POST",
            output: { description: null, kind: "json" },
            rateLimits: [],
            responseHeaders: {},
            status: 200,
            webhook: null,
            path: "/api/upload",
          },
        },
      ],
    } as never);
    expect(source).toContain("upload");
    expect(() => {
      applyDraftAndSearch(
        {
          definition: { search: ["missing"], type: "content" },
          entries: [{ collection: "posts", data: { title: "x" }, id: "a" }],
          name: "posts",
        } as never,
        false,
      );
    }).toThrow('search field "missing" is not a data field');
  });

  it("follows orphan imports past non-string and unmapped specifiers", async () => {
    const root = await appWith({
      "endpoints/echo.ts": [
        'import { defineEndpoint } from "@kamski-js/backend";',
        "export const a = async () => import(123);",
        'export const b = async () => import("./missing.js");',
        "export default defineEndpoint({}, () => ({}));",
        "",
      ].join("\n"),
      "transformer.ts": [
        'import { value } from "./missing.js";',
        'type Helper = import("./helper.js").Value;',
        "export const out = value;",
        "export type { Helper };",
        "",
      ].join("\n"),
      "helper.ts": "export type Value = number;\nexport const value = 1;\n",
    });
    await expect(
      assertNoOrphanEndpointDeclarations({
        config: resolveConfig(),
        endpointsFiles: ["echo.ts"],
        root,
      }),
    ).resolves.toBeUndefined();
    await expect(imageTransformerHash(join(root, "transformer.ts"))).rejects.toThrow(
      "cannot be resolved",
    );
    expect(await listBundleFiles(join(root, "missing-dir"))).toEqual([]);
  });

  it("skips remote images without a format and merges missing stylesheets", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from([137, 80, 78, 71]));
    });
    await new Promise<void>((resolvePromise) => {
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const address = server.address() as { port: number };
    const root = await tempRoot();
    try {
      const result = await generateImages({
        config: {
          ...resolveConfig(),
          images: { remote: { hero: `http://127.0.0.1:${address.port}/hero` } },
        },
        frameworkInternal: "@kamski-js/frontend/internal",
        manifestFile: join(root, "images.ts"),
        root,
        stagingDir: join(root, "staging"),
      });
      expect(result.files).toEqual([]);
    } finally {
      server.close();
    }
    const written: string[] = [];
    const sheets = await collectBuildStylesheets({
      clientCssFiles: [join(root, "missing.css")],
      outDir: join(root, "dist"),
      outDirName: "dist",
      publicFiles: ["assets/client.css"],
      root,
      serverCssFiles: [],
      written,
    });
    expect(sheets).toEqual([]);
    const source = join(root, "a.css");
    await writeFile(source, ".a { color: red; }");
    await expect(
      mergeStylesheets({ sources: [source], target: join(root, "merged.css") }),
    ).resolves.toBe(true);
  });
});

describe("final build edge branches 2", () => {
  it("generates a server entry without a body limit", () => {
    const source = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "@kamski-js/frontend/internal",
      frameworkMarkdown: "@kamski-js/frontend/internal/markdown",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pageCacheFile: "/app/.kamski/page-cache.ts",
      pages: [],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).toContain("renderRoute");
  });

  it("dedupes a public client bundle against the built client bundle", async () => {
    const app = await copyFixture("mini");
    await mkdir(join(app, "public", "assets"), { recursive: true });
    await writeFile(join(app, "public", "assets", "client.js"), "export {};\n");
    const result = await buildApp(app);
    expect(result.written.filter((file) => file.endsWith("assets/client.js"))).toHaveLength(1);
  });

  it("analyzes past an invalid config and reads jobs from the fallback bundle", async () => {
    const root = await appWith({
      "dist/assets/client.js": "export {};\n",
      "kamski.config.ts": "export default { title: 42 };\n",
      "workers/entry-server.js": "export const jobs = null;\n",
    });
    expect(await main(["analyze", root])).toBe(0);
    const workDir = join(root, ".kamski");
    await mkdir(workDir, { recursive: true });
    const output = await writeCloudflareOutput({
      config: resolveConfig(),
      hasError: false,
      hasNotfound: false,
      pages: [],
      root,
      workDir,
      workersDir: join(root, "workers"),
    });
    expect(output.notes).toBeDefined();
    const source = join(root, "tree-source");
    await mkdir(source, { recursive: true });
    await execFileAsync("mkfifo", [join(source, "pipe")]);
    const { linkOrCopyTree } = await import("./server/cloudflare-files.ts");
    await linkOrCopyTree(source, join(root, "linked"));
  });
});

describe("final build edge branches 3", () => {
  it("names string-literal island exports and localized content without missing mode", async () => {
    expect(islandFileHasDefaultExport('const x = 1;\nexport { x as "default" };\n')).toBe(false);
    const { contentModuleSource } = await import("./build/content-module.ts");
    const source = contentModuleSource({
      content: {},
      i18n: { defaultLocale: "en", locales: ["en", "ja"] },
    });
    expect(source).toContain('"defaultLocale":"en"');
    const root = await appWith({
      "helper.ts": "export type Value = number;\n",
      "transformer.ts": 'type Helper = import("./helper.ts").Value;\nexport type { Helper };\n',
    });
    await expect(imageTransformerHash(join(root, "transformer.ts"))).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
  });

  it("generates a server entry with a body limit", () => {
    const source = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["echo.ts"],
      errorFile: null,
      frameworkInternal: "@kamski-js/frontend/internal",
      frameworkMarkdown: "@kamski-js/frontend/internal/markdown",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      maxBodyBytes: 1234,
      notfoundFile: null,
      openapi: null,
      pageCacheFile: "/app/.kamski/page-cache.ts",
      pages: [],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).toContain("1234");
  });
});

describe("final build edge branches 4", () => {
  it("builds past a client-only css extraction failure", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig, definePlugin } from "@kamski-js/frontend";',
        "export default defineConfig({",
        '  plugins: [definePlugin({ name: "client-boom", vite: { module: "./lib/plugin.ts" } })],',
        "});",
        "",
      ].join("\n"),
    );
    await writeFile(
      join(app, "lib", "plugin.ts"),
      [
        'import { defineVitePlugin } from "@kamski-js/frontend";',
        "export default defineVitePlugin(() => ({",
        '  name: "client-boom",',
        "  transform(code, id, options) {",
        '    if (options?.ssr !== true && id.includes("entry-server")) {',
        '      throw new Error("client extract boom");',
        "    }",
        "    return null;",
        "  },",
        "}));",
        "",
      ].join("\n"),
    );
    const result = await buildApp(app);
    expect(result.written).toContain("dist/index.html");
  });
});
