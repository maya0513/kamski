import { describe, expect, it } from "vite-plus/test";
import { clientModuleSource } from "../src/build/client-module.ts";
import { islandEntrySource } from "../src/build/entry-sources.ts";
import { serverEntrySource } from "../src/build/server-entry.ts";
import { serverEntryArgs, serverEntryWith } from "./server-entry-helpers.ts";

function entryWith(pages: { pattern: string; file: string; markdown?: boolean }[]): string {
  return serverEntryWith({
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    imagesManifestFile: "/app/.kamski/images.ts",
    pages,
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
    const base = serverEntryArgs({ endpointsFiles: ["health.ts"] });
    const source = serverEntrySource(base);
    expect(source).toContain(
      'import { createRouteEntries, type DiscoveredEndpoint } from "@kamski-js/backend/internal";',
    );
    expect(source).toContain(
      'import { dispatchRequest, dispatchSocket, type SocketTransport } from "@kamski-js/backend";',
    );
    expect(source).not.toContain("route-table");
  });

  it("omits backend imports when there are no endpoints", () => {
    const source = serverEntryWith({
      openapi: { title: "My API", version: "1.0.0" },
      pages: [{ file: "index.tsx", pattern: "/" }],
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
    const withFeeds = serverEntryWith({
      feedsFiles: ["blog.ts"],
      pages: [{ pattern: "/", file: "index.tsx" }],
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
    expect(withMarkdown).toContain(
      'import { localizedMarkdownRoute, markdownRoute } from "/fw/render/markdown.ts";',
    );
  });

  it("marks the environment as bound inside bindEnv for apps with a server file", () => {
    const source = serverEntryWith({
      pages: [{ pattern: "/", file: "index.tsx" }],
      serverFile: "/app/kamski.server.ts",
    });
    expect(source).toContain("    envBound = true;");
  });

  it("does not import generateOpenApi when openapi is disabled", () => {
    const source = serverEntryWith({
      endpointsFiles: ["health.ts"],
      pages: [{ pattern: "/", file: "index.tsx" }],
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
      'import { createApiClient, type ApiCallErrors, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiCallStreamError, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
    );
    expect(source).toContain('import type endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import type endpoint1 from "/app/endpoints/echo.ts";');
    expect(source).toContain('"GET /api/health": typeof endpoint0;');
    expect(source).toContain('"POST /api/echo": typeof endpoint1;');
    expect(source).toContain('{ key: "POST /api/echo", method: "POST", path: "/api/echo" },');
    expect(source).toContain(
      "export type Errors = { [K in keyof EndpointMap]: ApiCallErrors<EndpointMap[K]> };",
    );
    expect(source).toContain(
      "export type Events = { [K in keyof EndpointMap]: ApiCallEvents<EndpointMap[K]> };",
    );
    expect(source).toContain(
      "export type StreamErrors = { [K in keyof EndpointMap]: ApiCallStreamError<EndpointMap[K]> };",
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
          socket: false,
          sse: true,
        },
      ],
    });
    expect(source).toContain(
      '{ key: "GET /api/events", method: "GET", path: "/api/events", sse: true },',
    );
  });

  it("marks declared error statuses in the generated route data", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/login.ts",
          errorStatuses: [401, 429],
          key: "POST /api/login",
          method: "POST",
          multipart: false,
          path: "/api/login",
          rawErrorStatuses: [429],
        },
      ],
    });
    expect(source).toContain(
      '{ key: "POST /api/login", method: "POST", path: "/api/login", errorStatuses: [401,429], rawErrorStatuses: [429] },',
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
        'import { createApiClient, type ApiCallErrors, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiCallStreamError, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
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
        "export type Errors = { [K in keyof EndpointMap]: ApiCallErrors<EndpointMap[K]> };",
        "",
        "export type Events = { [K in keyof EndpointMap]: ApiCallEvents<EndpointMap[K]> };",
        "",
        "export type StreamErrors = { [K in keyof EndpointMap]: ApiCallStreamError<EndpointMap[K]> };",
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

describe("clientModuleSource declarations reaching the client", () => {
  it("embeds the declared CSRF cookie name and exports it", () => {
    const source = clientModuleSource({
      endpoints: [
        {
          absPath: "/app/endpoints/login.ts",
          csrfCookieName: "__Host-kamski_csrf",
          key: "POST /api/login",
          method: "POST",
          multipart: false,
          path: "/api/login",
        },
        {
          absPath: "/app/endpoints/health.ts",
          csrfCookieName: null,
          key: "GET /api/health",
          method: "GET",
          multipart: false,
          path: "/api/health",
        },
      ],
    });
    expect(source).toContain('export const csrfCookieName = "__Host-kamski_csrf";');
    expect(source).toContain('    csrfCookieName: "__Host-kamski_csrf",');
    expect(source).toContain("    ...options,");
  });

  it("rejects endpoints naming different CSRF cookies", () => {
    expect(() =>
      clientModuleSource({
        endpoints: [
          {
            absPath: "/app/endpoints/a.ts",
            csrfCookieName: "a_csrf",
            key: "POST /api/a",
            method: "POST",
            multipart: false,
            path: "/api/a",
          },
          {
            absPath: "/app/endpoints/b.ts",
            csrfCookieName: "b_csrf",
            key: "POST /api/b",
            method: "POST",
            multipart: false,
            path: "/api/b",
          },
        ],
      }),
    ).toThrow("different CSRF cookies");
  });

  it("embeds validation message overrides with the default locale", () => {
    const source = clientModuleSource({
      endpoints: [],
      validationMessages: {
        defaultLocale: "en",
        messageFormat: "simple",
        messages: { ja: { required: "{field} は必須です" } },
      },
    });
    expect(source).toContain(
      'validationMessages: { defaultLocale: "en", messages: {"ja":{"required":"{field} は必須です"}} },',
    );
    expect(source).not.toContain("formatIcuMessage");
  });

  it("renders ICU validation overrides through the i18n formatter", () => {
    const source = clientModuleSource({
      endpoints: [],
      validationMessages: {
        defaultLocale: "en",
        messageFormat: "icu",
        messages: { en: { string_too_short: "{field} is too short" } },
      },
    });
    expect(source).toContain('import { formatIcuMessage } from "@kamski-js/i18n";');
    expect(source).toContain(
      "format: (locale, template, params) => formatIcuMessage(locale, template, params),",
    );
  });
});
