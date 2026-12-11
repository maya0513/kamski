import { describe, expect, it } from "vite-plus/test";
import { clientModuleSource } from "../src/build/client-module.ts";
import { islandEntrySource } from "../src/build/entry-sources.ts";
import { serverEntrySource } from "../src/build/server-entry.ts";

function entryWith(pages: { pattern: string; file: string; markdown?: boolean }[]): string {
  return serverEntrySource({
    appFile: null,
    endpointsAbsDir: "/app/endpoints",
    endpointsFiles: [],
    errorFile: null,
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    frameworkInternal: "/fw/internal.ts",
    frameworkMarkdown: "/fw/render/markdown.ts",
    pageCacheFile: "/app/.kamski/page-cache.ts",
    imagesManifestFile: "/app/.kamski/images.ts",
    islandFiles: [],
    islandsAbsDir: "/app/islands",
    layouts: [],
    notfoundFile: null,
    openapi: null,
    pages,
    root: "/app",
    routesDir: "routes",
    serverFile: null,
  });
}

describe("islandEntrySource", () => {
  it("produces the exact source", () => {
    expect(islandEntrySource("/app/islands/Counter.tsx")).toBe(
      [
        "// kamski build が生成する island エントリ。型検査は利用者プロジェクト側で行う。",
        'import def from "/app/islands/Counter.tsx";',
        "export default def.definition.component;",
        "",
      ].join("\n"),
    );
  });
});

describe("serverEntrySource backend imports", () => {
  it("imports the route table builder through the backend internal subpath", () => {
    const base = {
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      frameworkMarkdown: "/fw/render/markdown.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    };
    const source = serverEntrySource(base);
    expect(source).toContain(
      'import { createRouteEntries, type DiscoveredEndpoint } from "@kamski-js/backend/internal";',
    );
    expect(source).toContain('import { dispatchRequest } from "@kamski-js/backend";');
    expect(source).not.toContain("route-table");
  });

  it("omits backend imports when there are no endpoints", () => {
    const source = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      frameworkMarkdown: "/fw/render/markdown.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: { title: "My API", version: "1.0.0" },
      pages: [{ file: "index.tsx", pattern: "/" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).not.toContain("@kamski-js/backend");
  });
});

describe("serverEntrySource generated text details", () => {
  it("starts with the generated-file header comment", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(
      source.startsWith(
        "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。\n" +
          'import { h, type ComponentType, type VNode } from "preact";',
      ),
    ).toBe(true);
  });

  it("imports the feed helpers only when feeds exist and resolves feeds from the default directory", () => {
    const withFeeds = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      feedsFiles: ["blog.ts"],
      frameworkInternal: "/fw/internal.ts",
      frameworkMarkdown: "/fw/render/markdown.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(withFeeds).toContain("  assertFeedDefinition,\n  renderFeed,\n");
    expect(withFeeds).toContain('import feed0 from "/app/feeds/blog.ts";');
    const withoutFeeds = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutFeeds).not.toContain("assertFeedDefinition");
    expect(withoutFeeds).not.toContain("renderFeed,");
  });

  it("imports markdownRoute only when a markdown page exists", () => {
    const withoutMarkdown = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutMarkdown).not.toContain("markdownRoute");
    const withMarkdown = entryWith([
      { pattern: "/guide", file: "guide.md", markdown: true },
      { pattern: "/", file: "index.tsx" },
    ]);
    expect(withMarkdown).toContain('import { markdownRoute } from "/fw/render/markdown.ts";');
  });

  it("marks the environment as bound inside bindEnv for apps with a server file", () => {
    const source = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      frameworkMarkdown: "/fw/render/markdown.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: "/app/kamski.server.ts",
    });
    expect(source).toContain("    envBound = true;");
  });

  it("does not import generateOpenApi when openapi is disabled", () => {
    const source = serverEntrySource({
      appFile: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      frameworkMarkdown: "/fw/render/markdown.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).not.toContain("generateOpenApi");
  });
});
describe("clientModuleSource", () => {
  it("generates a typed client with the declaration table as data and types by import", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/health.ts",
          key: "GET /api/health",
          method: "GET",
          multipart: false,
          path: "/api/health",
        },
        {
          absPath: "/app/endpoints/echo.ts",
          key: "POST /api/echo",
          method: "POST",
          multipart: false,
          path: "/api/echo",
        },
      ],
    });
    expect(source).toContain(
      'import { createApiClient, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
    );
    expect(source).toContain('import type endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import type endpoint1 from "/app/endpoints/echo.ts";');
    expect(source).toContain('"GET /api/health": typeof endpoint0;');
    expect(source).toContain('"POST /api/echo": typeof endpoint1;');
    expect(source).toContain('{ key: "POST /api/echo", method: "POST", path: "/api/echo" },');
    expect(source).toContain(
      "export type Events = { [K in keyof EndpointMap]: ApiCallEvents<EndpointMap[K]> };",
    );
    expect(source).toContain(
      "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    );
  });

  it("marks sse endpoints in the generated route data", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/events.ts",
          key: "GET /api/events",
          method: "GET",
          multipart: false,
          path: "/api/events",
          sse: true,
        },
      ],
    });
    expect(source).toContain(
      '{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true },',
    );
  });

  it("generates an empty client for an app without endpoints", () => {
    const source = clientModuleSource({ endpoints: [] });
    expect(source).toContain("export interface EndpointMap {\n}");
    expect(source).toContain("return createApiClient<EndpointMap>([");
  });

  it("produces the exact source for a single endpoint", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/health.ts",
          key: "GET /api/health",
          method: "GET",
          multipart: false,
          path: "/api/health",
        },
      ],
    });
    expect(source).toBe(
      [
        "// kamski build が生成する型付きクライアント。手で編集しないこと。",
        'import { createApiClient, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
        'import type endpoint0 from "/app/endpoints/health.ts";',
        "",
        "export interface EndpointMap {",
        '  "GET /api/health": typeof endpoint0;',
        "}",
        "",
        "export type Inputs = { [K in keyof EndpointMap]: ApiCallInput<EndpointMap[K]> };",
        "",
        "export type Outputs = { [K in keyof EndpointMap]: ApiCallOutput<EndpointMap[K]> };",
        "",
        "export type Events = { [K in keyof EndpointMap]: ApiCallEvents<EndpointMap[K]> };",
        "",
        "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
        "  return createApiClient<EndpointMap>([",
        '    { key: "GET /api/health", method: "GET", path: "/api/health" },',
        "  ], options);",
        "}",
        "",
      ].join("\n"),
    );
  });
});
