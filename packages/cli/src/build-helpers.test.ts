import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  assertIslandDefaultExports,
  assertNoPublicRuntimeCollisions,
  copyPublicFiles,
  isSkippedScanDirectory,
  islandFileHasDefaultExport,
  partitionRendered,
} from "./build/build-helpers.ts";
import { writeClientModule, type DiscoveryEndpoint } from "./build/client-module.ts";
import { backendSource, discoveryEntrySource } from "./build/generated-sources.ts";
import { navigationSpread } from "@kamski-js/frontend/internal";
import type { EndpointDeclarationData } from "@kamski-js/backend";

function discovery(
  file: string,
  overrides: Partial<EndpointDeclarationData> = {},
): DiscoveryEndpoint {
  return {
    csrfCookieName: null,
    declaration: {
      auth: { kind: "public" },
      body: { description: null, kind: "none" },
      cors: null,
      errors: [],
      idempotency: null,
      input: { headers: null, params: null, query: null },
      invalidates: { kind: "none", templates: [] },
      method: "GET",
      output: { description: null, kind: "json" },
      path: "/a",
      rateLimits: [],
      responseHeaders: {},
      status: 200,
      formResponse: null,
      transport: ["fetch"],
      webhook: null,
      ...overrides,
    },
    file,
  };
}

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

describe("assertNoPublicRuntimeCollisions", () => {
  it("accepts files that do not sit on a runtime page path", () => {
    expect(() => {
      assertNoPublicRuntimeCollisions(["robots.txt", "about.html", "docs/index.html"], {
        "/": { render: "server" },
        "/about": { render: "static" },
        "/live": { render: "client" },
      });
    }).not.toThrow();
    expect(() => {
      assertNoPublicRuntimeCollisions([], { "/live": { render: "server" } });
    }).not.toThrow();
  });

  it("rejects a file served at the path of a server-rendered page", () => {
    expect(() => {
      assertNoPublicRuntimeCollisions(["live.html"], { "/live": { render: "server" } });
    }).toThrow("public file live.html is served at /live");
    expect(() => {
      assertNoPublicRuntimeCollisions(["live"], { "/live": { render: "server" } });
    }).toThrow("public file live is served at /live");
    expect(() => {
      assertNoPublicRuntimeCollisions(["index.html"], { "/": { render: "server" } });
    }).toThrow("public file index.html is served at /");
    expect(() => {
      assertNoPublicRuntimeCollisions(["docs/index.html"], { "/docs": { render: "server" } });
    }).toThrow("public file docs/index.html is served at /docs");
    expect(() => {
      assertNoPublicRuntimeCollisions(["app.html"], { "/app": { render: "client" } });
    }).toThrow("which is also the path of a page rendered in the browser");
  });
});

describe("islandFileHasDefaultExport", () => {
  it("accepts the default-export forms island files use", () => {
    expect(
      islandFileHasDefaultExport('export default defineIsland(Counter, { trigger: "load" });\n'),
    ).toBe(true);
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
    await writeFile(
      join(dir, "Counter.tsx"),
      'export default defineIsland(Counter, { trigger: "load" });\n',
    );
    await writeFile(join(dir, "format.ts"), "export function formatLabel() {}\n");
    await expect(
      assertIslandDefaultExports({ files: ["Counter.tsx"], islandsAbs: dir }),
    ).resolves.toBeUndefined();
    await expect(
      assertIslandDefaultExports({ files: ["Counter.tsx", "format.ts"], islandsAbs: dir }),
    ).rejects.toThrow('island file "format.ts" has no default export');
  });
});

describe("backendSource", () => {
  it("produces the exact no-endpoints lines", () => {
    expect(backendSource({ endpointsFiles: [], openapi: null, pages: [] })).toEqual([
      "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean; transport: string[] }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request, _execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response | null> {",
      "  return null;",
      "}",
      "export async function executeSocket(): Promise<null> {",
      "  return null;",
      "}",
    ]);
  });

  it("marks endpoints whose rate limit rejects a missing client ip", () => {
    const lines = backendSource({
      endpointsFiles: ["login.ts"],
      openapi: null,
      pages: [],
    }).join("\n");
    expect(lines).toContain("rateLimitRejectsMissingIp: (found.endpoint.rateLimits ?? []).some(");
    expect(lines).toContain('rateLimit.key === "ip" && rateLimit.onMissingIp === "reject"');
  });
});

describe("navigationSpread", () => {
  it("passes the loader as the navigation source for island-less pages when enabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: "swap" }),
    ).toEqual({ navigationSrc: "/assets/client.js" });
  });

  it("stays empty when navigation is disabled, islands exist, or no loader was built", () => {
    const base = { islandCount: 0, loaderSrc: "/assets/client.js", navigation: "swap" as const };
    expect(navigationSpread({ ...base, navigation: "document" })).toEqual({});
    expect(navigationSpread({ ...base, islandCount: 2 })).toEqual({});
    expect(navigationSpread({ ...base, loaderSrc: undefined })).toEqual({});
    expect(navigationSpread({ ...base, navigation: "spa" })).toEqual({});
    expect(navigationSpread({ ...base, clientPage: true })).toEqual({});
  });
});

describe("discoveryEntrySource", () => {
  it("imports each declaration and lists its file, method and path", () => {
    const source = discoveryEntrySource(["health.ts", "users.ts"], "/app/endpoints");
    expect(source).toContain('import endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import endpoint1 from "/app/endpoints/users.ts";');
    expect(source).toContain('import { endpointDeclaration } from "@kamski-js/backend";');
    expect(source).toContain(
      'import { declaredCsrfCookieName } from "@kamski-js/backend/internal";',
    );
    expect(source).toContain(
      '{ csrfCookieName: declaredCsrfCookieName(endpoint0), declaration: endpointDeclaration(endpoint0), file: "health.ts" },',
    );
    expect(source).toContain(
      '{ csrfCookieName: declaredCsrfCookieName(endpoint1), declaration: endpointDeclaration(endpoint1), file: "users.ts" },',
    );
  });

  it("produces an empty list for no declarations", () => {
    expect(discoveryEntrySource([], "/app/endpoints")).toBe("export const endpointList = [\n];\n");
  });
});

describe("writeClientModule", () => {
  it("writes nothing when the endpoint list is empty", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({ endpointList: [], endpointsAbsDir: "/app/endpoints", workDir });
    expect(existsSync(join(workDir, "client.ts"))).toBe(false);
  });

  it("writes the typed client module for the discovered endpoints", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [discovery("health.ts", { path: "/api/health" })],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain('"GET /api/health"');
    expect(source).toContain("/app/endpoints/health.ts");
    expect(source).not.toContain("multipart");
  });

  it("marks multipart and sse endpoints in the generated route data", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [
        discovery("upload.ts", {
          body: { description: null, kind: "multipart" },
          method: "POST",
          path: "/api/upload",
        }),
        discovery("events.ts", { output: { kind: "sse" }, path: "/api/events" }),
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/upload", method: "POST", path: "/api/upload", multipart: true, transport: ["fetch"] }',
    );
    expect(source).toContain(
      '{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true, transport: ["fetch"] }',
    );
  });
});

describe("writeClientModule route data", () => {
  it("carries body field shapes into the generated route data", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [
        discovery("upload.ts", {
          body: {
            description: {
              kind: "object",
              shape: {
                tags: { item: { kind: "string" }, kind: "array" },
                title: { kind: "string" },
              },
            },
            kind: "multipart",
          },
          method: "POST",
          path: "/api/upload",
        }),
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      'bodyFields: {"tags":{"kind":"string","required":true,"array":true},"title":{"kind":"string","required":true}}',
    );
  });

  it("marks endpoints whose body cannot be described as form-unavailable", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [
        discovery("custom.ts", {
          body: { description: null, kind: "json" },
          method: "POST",
          path: "/api/custom",
        }),
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/custom", method: "POST", path: "/api/custom", transport: ["fetch"], formUnavailable: true }',
    );
  });
});

describe("isSkippedScanDirectory", () => {
  it("skips generated, dependency and test directories plus configured output dirs", () => {
    const config = { outDir: "dist", publicDir: "public" };
    for (const dir of [
      "dist",
      "public",
      "node_modules",
      "coverage",
      "test",
      ".kamski",
      "lib/node_modules",
      "lib/coverage",
      "lib/.hidden",
    ]) {
      expect(isSkippedScanDirectory(dir, config)).toBe(true);
    }
    for (const dir of ["lib", "lib/test", "routes", "build"]) {
      expect(isSkippedScanDirectory(dir, config)).toBe(false);
    }
    expect(isSkippedScanDirectory("build/out", { outDir: "build/out", publicDir: "static" })).toBe(
      true,
    );
    expect(isSkippedScanDirectory("dist", { outDir: "build/out", publicDir: "static" })).toBe(
      false,
    );
  });
});

describe("copyPublicFiles", () => {
  it("copies the scanned files except _headers and records them", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-public-"));
    await mkdir(join(root, "public", "nested"), { recursive: true });
    await writeFile(join(root, "public", "robots.txt"), "robots");
    await writeFile(join(root, "public", "nested", "style.css"), "body {}");
    await writeFile(join(root, "public", "_headers"), "/x\n\tX-Test: 1\n");
    const written: string[] = [];
    await copyPublicFiles({
      files: ["_headers", "nested/style.css", "robots.txt"],
      outDir: join(root, "dist"),
      publicDir: "public",
      root,
      written,
    });
    expect(await readFile(join(root, "dist", "robots.txt"), "utf8")).toBe("robots");
    expect(await readFile(join(root, "dist", "nested", "style.css"), "utf8")).toBe("body {}");
    expect(existsSync(join(root, "dist", "_headers"))).toBe(false);
    expect(written.toSorted()).toEqual(["dist/nested/style.css", "dist/robots.txt"]);
  });
});
