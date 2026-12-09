import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  assertDiscoveryModule,
  assertIslandDefaultExports,
  assertNoPublicSsrCollisions,
  backendSource,
  discoveryEntrySource,
  generateClientModuleEarly,
  islandFileHasDefaultExport,
  openapiArg,
  pageCacheModuleSource,
  pageCacheSource,
  partitionRendered,
  writeClientModule,
  writeOpenApiDocument,
} from "../src/build/build-helpers.ts";
import { navigationSpread } from "../src/routing/navigation.ts";
import { resolveConfig } from "../src/config.ts";

describe("partitionRendered", () => {
  it("keeps the note of a skipped item and drops skipped items without one", () => {
    const result = partitionRendered([
      { note: "redirect at build time", path: "/draft", skipped: true },
      { path: "/plain", skipped: true },
    ]);
    expect(result).toEqual({
      notes: ["redirect at build time"],
      routes: [],
      skipped: ["/draft", "/plain"],
    });
  });
});

describe("assertNoPublicSsrCollisions", () => {
  it("accepts files that do not sit on an ssr page path", () => {
    expect(() => {
      assertNoPublicSsrCollisions(["robots.txt", "about.html", "docs/index.html"], {
        "/": "ssr",
        "/about": "ssg",
        "/live": "ssr",
      });
    }).not.toThrow();
    expect(() => {
      assertNoPublicSsrCollisions([], { "/live": "ssr" });
    }).not.toThrow();
  });

  it("rejects a file served at the path of an ssr page", () => {
    expect(() => {
      assertNoPublicSsrCollisions(["live.html"], { "/live": "ssr" });
    }).toThrow("public file live.html is served at /live");
    expect(() => {
      assertNoPublicSsrCollisions(["live"], { "/live": "ssr" });
    }).toThrow("public file live is served at /live");
    expect(() => {
      assertNoPublicSsrCollisions(["index.html"], { "/": "ssr" });
    }).toThrow("public file index.html is served at /");
    expect(() => {
      assertNoPublicSsrCollisions(["docs/index.html"], { "/docs": "ssr" });
    }).toThrow("public file docs/index.html is served at /docs");
  });
});

describe("islandFileHasDefaultExport", () => {
  it("accepts the default-export forms island files use", () => {
    expect(islandFileHasDefaultExport("export default defineIsland(Counter);\n")).toBe(true);
    expect(islandFileHasDefaultExport("export default function Counter() {}\n")).toBe(true);
    expect(islandFileHasDefaultExport("const x = 1;\nexport { x as default };\n")).toBe(true);
    expect(islandFileHasDefaultExport('export { default } from "./Counter.tsx";\n')).toBe(true);
    expect(islandFileHasDefaultExport('export { other, default } from "./Counter.tsx";\n')).toBe(
      true,
    );
    expect(islandFileHasDefaultExport('export { default, other } from "./Counter.tsx";\n')).toBe(
      true,
    );
    expect(islandFileHasDefaultExport('export { x as default } from "./impl.ts";\n')).toBe(true);
  });

  it("rejects files without a default export", () => {
    expect(islandFileHasDefaultExport("export function formatLabel() {}\n")).toBe(false);
    expect(islandFileHasDefaultExport("export const x = 1;\n")).toBe(false);
    expect(islandFileHasDefaultExport('export { default as Label } from "./x.ts";\n')).toBe(false);
    expect(islandFileHasDefaultExport("const x = 1;\n")).toBe(false);
  });
});

describe("assertIslandDefaultExports", () => {
  it("passes files with a default export and names the first one without", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kamski-islands-"));
    await writeFile(join(dir, "Counter.tsx"), "export default defineIsland(Counter);\n");
    await writeFile(join(dir, "format.ts"), "export function formatLabel() {}\n");
    await expect(
      assertIslandDefaultExports({ files: ["Counter.tsx"], islandsAbs: dir }),
    ).resolves.toBeUndefined();
    await expect(
      assertIslandDefaultExports({ files: ["Counter.tsx", "format.ts"], islandsAbs: dir }),
    ).rejects.toThrow('island file "format.ts" has no default export');
  });
});

describe("pageCacheSource", () => {
  it("produces the exact page cache wiring lines", () => {
    expect(pageCacheSource("/app/.kamski/page-cache.ts")).toEqual([
      "const pageCacheDecls = new Map<string, { ttlMs: number; tags: string[] }>();",
      "for (const [pattern, mod] of Object.entries(modules)) {",
      "  if (mod.cache !== undefined) {",
      "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
      "  }",
      "}",
      'import { pageCache } from "/app/.kamski/page-cache.ts";',
      'export { invalidatePageCache } from "/app/.kamski/page-cache.ts";',
    ]);
  });
});

describe("pageCacheModuleSource", () => {
  it("produces the shared page cache module holding the cache instance", () => {
    expect(pageCacheModuleSource("/fw/internal.ts")).toBe(
      [
        "// kamski build が生成するページキャッシュの共有モジュール。手で編集しないこと。",
        'import { PageCache, type PageMeta, type RenderedPage } from "/fw/internal.ts";',
        "export const pageCache = new PageCache<{ title: string; meta: PageMeta | undefined; page: RenderedPage }>();",
        "export function invalidatePageCache(tags: string[]): void {",
        "  pageCache.invalidateTags(tags);",
        "}",
        "",
      ].join("\n"),
    );
  });
});

describe("backendSource", () => {
  it("produces the exact no-endpoints lines", () => {
    expect(backendSource({ endpointsFiles: [], openapi: null, pages: [] })).toEqual([
      "export const endpointList: { file: string; method: string; path: string }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
      "  return null;",
      "}",
    ]);
  });
});

describe("navigationSpread", () => {
  it("passes the loader as the navigation source for island-less pages when enabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: true }),
    ).toEqual({ navigationSrc: "/assets/client.js" });
  });

  it("stays empty when navigation is disabled, islands exist, or no loader was built", () => {
    const base = { islandCount: 0, loaderSrc: "/assets/client.js", navigation: true };
    expect(navigationSpread({ ...base, navigation: false })).toEqual({});
    expect(navigationSpread({ ...base, islandCount: 2 })).toEqual({});
    expect(navigationSpread({ ...base, loaderSrc: undefined })).toEqual({});
  });
});

describe("discoveryEntrySource", () => {
  it("imports each declaration and lists its file, method and path", () => {
    const source = discoveryEntrySource(["health.ts", "users.ts"], "/app/endpoints");
    expect(source).toContain('import endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import endpoint1 from "/app/endpoints/users.ts";');
    expect(source).toContain(
      'import { bodyFieldShapes, hasUndescribedBody, isMultipartBody, isSseOutput } from "@kamski-js/backend";',
    );
    expect(source).toContain(
      '{ fields: bodyFieldShapes(endpoint0.input.body), file: "health.ts", method: endpoint0.method, multipart: isMultipartBody(endpoint0.input.body), path: endpoint0.path, sse: isSseOutput(endpoint0.output), undescribedBody: hasUndescribedBody(endpoint0.input.body) },',
    );
    expect(source).toContain(
      '{ fields: bodyFieldShapes(endpoint1.input.body), file: "users.ts", method: endpoint1.method, multipart: isMultipartBody(endpoint1.input.body), path: endpoint1.path, sse: isSseOutput(endpoint1.output), undescribedBody: hasUndescribedBody(endpoint1.input.body) },',
    );
  });

  it("produces an empty list for no declarations", () => {
    expect(discoveryEntrySource([], "/app/endpoints")).toBe("export const endpointList = [\n];\n");
  });
});

describe("writeClientModule", () => {
  it("writes nothing when the endpoint list is empty", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule(workDir, [], "/app/endpoints");
    expect(existsSync(join(workDir, "client.ts"))).toBe(false);
  });

  it("writes the typed client module for the discovered endpoints", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule(
      workDir,
      [{ file: "health.ts", method: "GET", multipart: false, path: "/api/health", sse: false }],
      "/app/endpoints",
    );
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain('"GET /api/health"');
    expect(source).toContain("/app/endpoints/health.ts");
    expect(source).not.toContain("multipart");
  });

  it("marks multipart and sse endpoints in the generated route data", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule(
      workDir,
      [
        { file: "upload.ts", method: "POST", multipart: true, path: "/api/upload", sse: false },
        { file: "events.ts", method: "GET", multipart: false, path: "/api/events", sse: true },
      ],
      "/app/endpoints",
    );
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/upload", method: "POST", path: "/api/upload", multipart: true }',
    );
    expect(source).toContain(
      '{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true }',
    );
  });

  it("carries body field shapes into the generated route data", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule(
      workDir,
      [
        {
          fields: { tags: { array: true, required: true }, title: { required: true } },
          file: "upload.ts",
          method: "POST",
          multipart: true,
          path: "/api/upload",
          sse: false,
        },
      ],
      "/app/endpoints",
    );
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      'bodyFields: {"tags":{"array":true,"required":true},"title":{"required":true}}',
    );
  });

  it("marks endpoints whose body cannot be described as form-unavailable", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule(
      workDir,
      [
        {
          file: "custom.ts",
          method: "POST",
          multipart: false,
          path: "/api/custom",
          sse: false,
          undescribedBody: true,
        },
      ],
      "/app/endpoints",
    );
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/custom", method: "POST", path: "/api/custom", formUnavailable: true }',
    );
  });
});

describe("generateClientModuleEarly", () => {
  it("does not build a discovery bundle when the app has no endpoints", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    let built = false;
    await generateClientModuleEarly({
      buildBundle: async () => {
        built = true;
        await Promise.resolve();
      },
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      workDir,
    });
    expect(built).toBe(false);
    expect(existsSync(join(workDir, "client.ts"))).toBe(false);
  });
});

describe("openapiArg", () => {
  it("is null without the openapi setting and carries title and version with it", () => {
    expect(openapiArg(resolveConfig())).toBeNull();
    expect(openapiArg(resolveConfig({ openapi: { title: "API", version: "2" } }))).toEqual({
      title: "API",
      version: "2",
    });
  });
});

describe("writeOpenApiDocument", () => {
  it("writes the document to the default file name and records it", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["openapi.json"]);
    expect(notes).toEqual([]);
    expect(await readFile(join(root, "openapi.json"), "utf8")).toBe('{\n  "openapi": "3.1.0"\n}\n');
  });

  it("honors an explicit file name", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: "spec.json",
      notes: [],
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["spec.json"]);
  });

  it("leaves a note instead of a file when there is no document", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: null,
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual([]);
    expect(notes).toEqual(["openapi output was skipped: the app has no endpoints"]);
  });
});

describe("assertDiscoveryModule", () => {
  it("accepts a discovery module with well-formed entries", () => {
    const mod = {
      endpointList: [
        {
          file: "a.ts",
          method: "GET",
          multipart: false,
          path: "/a",
          sse: true,
          undescribedBody: false,
        },
      ],
    };
    expect(assertDiscoveryModule(mod)).toBe(mod);
    expect(assertDiscoveryModule({ endpointList: [] }).endpointList).toEqual([]);
  });

  it("rejects non-object modules and missing or non-array endpoint lists", () => {
    for (const bad of [null, "x"]) {
      expect(() => assertDiscoveryModule(bad)).toThrow(
        "kamski endpoint discovery produced an invalid module",
      );
    }
    for (const bad of [{}, { endpointList: {} }]) {
      expect(() => assertDiscoveryModule(bad)).toThrow(
        "kamski endpoint discovery produced an invalid endpoint list",
      );
    }
  });

  it("rejects entries with malformed fields", () => {
    const entry = {
      file: "a.ts",
      method: "GET",
      multipart: false,
      path: "/a",
      sse: false,
      undescribedBody: false,
    };
    for (const bad of [
      null,
      { ...entry, file: 1 },
      { ...entry, method: 2 },
      { ...entry, path: 3 },
      { ...entry, multipart: "no" },
      { ...entry, sse: "no" },
      { ...entry, undescribedBody: "no" },
    ]) {
      expect(() => assertDiscoveryModule({ endpointList: [bad] })).toThrow(
        "kamski endpoint discovery produced an invalid endpoint entry",
      );
    }
  });
});
