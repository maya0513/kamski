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
import { writeClientModule } from "./build/client-module.ts";
import { backendSource, discoveryEntrySource } from "./build/generated-sources.ts";
import { navigationSpread } from "@kamski-js/frontend/internal";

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
      "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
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
    expect(lines).toContain('rateLimit.keyKind === "ip" && rateLimit.onMissingIp === "reject"');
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
    expect(source).toContain(
      'import { bodyFieldShapes, declaredCsrfCookieName, declaredErrorInfo, declaredFileBytes, hasUndescribedBody, isMultipartBody, isSocketOutput, isSseOutput } from "@kamski-js/backend/internal";',
    );
    expect(source).toContain(
      '{ csrfCookieName: declaredCsrfCookieName(endpoint0), declaredFileBytes: declaredFileBytes(endpoint0.input.body), ...declaredErrorInfo(endpoint0), fields: bodyFieldShapes(endpoint0.input.body), file: "health.ts", method: endpoint0.method, idempotent: endpoint0.idempotency !== undefined, webhook: endpoint0.webhook !== undefined, cors: endpoint0.cors === undefined ? null : { credentials: endpoint0.cors.credentials }, multipart: isMultipartBody(endpoint0.input.body), path: endpoint0.path, socket: isSocketOutput(endpoint0.output), sse: isSseOutput(endpoint0.output), undescribedBody: hasUndescribedBody(endpoint0.input.body) },',
    );
    expect(source).toContain(
      '{ csrfCookieName: declaredCsrfCookieName(endpoint1), declaredFileBytes: declaredFileBytes(endpoint1.input.body), ...declaredErrorInfo(endpoint1), fields: bodyFieldShapes(endpoint1.input.body), file: "users.ts", method: endpoint1.method, idempotent: endpoint1.idempotency !== undefined, webhook: endpoint1.webhook !== undefined, cors: endpoint1.cors === undefined ? null : { credentials: endpoint1.cors.credentials }, multipart: isMultipartBody(endpoint1.input.body), path: endpoint1.path, socket: isSocketOutput(endpoint1.output), sse: isSseOutput(endpoint1.output), undescribedBody: hasUndescribedBody(endpoint1.input.body) },',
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
      endpointList: [
        {
          csrfCookieName: null,
          file: "health.ts",
          method: "GET",
          idempotent: false,
          multipart: false,
          path: "/api/health",
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
      ],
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
        {
          csrfCookieName: null,
          file: "upload.ts",
          method: "POST",
          idempotent: false,
          multipart: true,
          path: "/api/upload",
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
        {
          csrfCookieName: null,
          file: "events.ts",
          method: "GET",
          idempotent: false,
          multipart: false,
          path: "/api/events",
          socket: false,
          sse: true,
          undescribedBody: false,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/upload", method: "POST", path: "/api/upload", multipart: true }',
    );
    expect(source).toContain(
      '{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true }',
    );
  });
});

describe("writeClientModule route data", () => {
  it("carries body field shapes into the generated route data", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [
        {
          fields: { tags: { array: true, required: true }, title: { required: true } },
          csrfCookieName: null,
          file: "upload.ts",
          method: "POST",
          idempotent: false,
          multipart: true,
          path: "/api/upload",
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      'bodyFields: {"tags":{"array":true,"required":true},"title":{"required":true}}',
    );
  });

  it("marks endpoints whose body cannot be described as form-unavailable", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    await writeClientModule({
      workDir,
      endpointList: [
        {
          csrfCookieName: null,
          file: "custom.ts",
          method: "POST",
          idempotent: false,
          multipart: false,
          path: "/api/custom",
          socket: false,
          sse: false,
          undescribedBody: true,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
      ],
      endpointsAbsDir: "/app/endpoints",
    });
    const source = await readFile(join(workDir, "client.ts"), "utf8");
    expect(source).toContain(
      '{ key: "POST /api/custom", method: "POST", path: "/api/custom", formUnavailable: true }',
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
