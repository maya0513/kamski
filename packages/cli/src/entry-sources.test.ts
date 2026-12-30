import { describe, expect, it } from "vite-plus/test";
import {
  loaderEntrySource,
  pageEntrySource,
  serverEntryTypesSource,
} from "./build/entry-sources.ts";
import { serverEntrySource } from "./build/server-entry.ts";
import { serverEntryArgs, serverEntryWith } from "./server-entry.test-helpers.ts";

function entryWith(
  pages: { pattern: string; file: string; markdown?: boolean }[],
  overrides: Parameters<typeof serverEntryWith>[0] = {},
): string {
  return serverEntryWith({
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    imagesManifestFile: "/app/.kamski/images.ts",
    pages,
    ...overrides,
  });
}

const serverFileEntryArgs = serverEntryArgs({
  endpointsFiles: ["health.ts"],
  pages: [{ pattern: "/", file: "index.tsx" }],
  serverFile: "/app/kamski.server.ts",
});
describe("serverEntrySource markdown pages", () => {
  it("imports markdown sources raw and synthesizes modules with markdownRoute", () => {
    const source = entryWith([
      { pattern: "/guide", file: "guide.md", markdown: true },
      { pattern: "/", file: "index.tsx" },
    ]);
    expect(source).toContain('import mdSrc0 from "/app/routes/guide.md?raw";');
    expect(source).toContain(
      '"/guide": withMarkdownParams("/guide", markdownRoute(mdSrc0, "guide.md")),',
    );
    expect(source).toContain('import * as mod1 from "/app/routes/index.tsx";');
    expect(source).toContain('"/": routeModule<AppCtx>(mod1),');
  });
  it("passes the directive registry to markdown pages when declared", () => {
    const source = entryWith([{ pattern: "/guide", file: "guide.md", markdown: true }], {
      markdownFile: "/app/kamski.markdown.ts",
    });
    expect(source).toContain('import directives from "/app/kamski.markdown.ts";');
    expect(source).toContain('markdownRoute(mdSrc0, "guide.md", directives)');
  });
  it("composes pages through composePage and passes slots and data to layouts", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "composePage(mod.default, { ...props, params, searchParams, locale, pathname, ...(request === undefined ? {} : { request }) }, layoutChain.length > 0)",
    );
    expect(source).toContain(
      "{ params, searchParams, locale, pathname, slots: composed.slots, data: mod.data }",
    );
  });
});
describe("serverEntrySource runtime wiring", () => {
  it("exports a null middleware and the runtime functions without a middleware file", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain("export const middleware: Middleware | null = null;");
    expect(source).toContain("export async function renderRuntimeRoute(");
    expect(source).toContain(
      'if ((mod.render ?? "static") === "static") return { skipped: true };',
    );
    expect(source).toContain("...(request === undefined ? {} : { request })");
  });
  it("wires the server file hooks into the entry and the dispatcher call", () => {
    const withServer = serverEntrySource(serverFileEntryArgs);
    expect(withServer).toContain(
      "const serverDeclaration = assertServerDeclaration(appServer.default);",
    );
    expect(withServer).toContain("...(hooks === null ? {} : { hooks }),");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutServer).toContain("export const hooks: DispatchHooks<AppCtx> | null = null;");
    expect(withoutServer).toContain(
      "export const health: HealthDeclaration<AppCtx> | null = null;",
    );
    expect(withoutServer).toContain("export const lifecycle: Lifecycle | null = null;");
    expect(withServer).toContain("serverDeclaration.health ?? null");
    expect(withServer).toContain("serverDeclaration.lifecycle ?? health?.lifecycle ?? null");
  });
  it("generates the OpenAPI document in the entry when openapi is enabled", () => {
    const openapiArgs = {
      endpointsFiles: ["health.ts"],
      openapi: { title: "My API", version: "1.0.0" },
    };
    const source = entryWith([{ pattern: "/", file: "index.tsx" }], {
      ...openapiArgs,
    });
    expect(source).toContain(
      'import { dispatchRequest, dispatchSocket, generateOpenApi, type SocketDispatchResult, type SocketTransport } from "@kamski-js/backend";',
    );
    expect(source).toContain(
      'generateOpenApi(backendRoutes, {"title":"My API","version":"1.0.0"});',
    );
    const disabled = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(disabled).toContain(
      "export const openApiDocument: Record<string, unknown> | null = null;",
    );
  });
  it("registers the _500 page as the /500 module when an error file exists", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }], { errorFile: "_500.tsx" });
    expect(source).toContain('"/500": routeModule<AppCtx>(mod1),');
    expect(source).toContain('import * as mod1 from "/app/routes/_500.tsx";');
  });
  it("wires the declared page cache into the runtime renderer", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      String.raw`pageCacheDecls.set(pattern, { declaration: normalizePageCache(pattern, mod.cache), keyPrefix: pageCacheGeneration + "\n" + pattern + "\n" });`,
    );
    expect(source).toContain(
      'import { bindPageCacheStore, currentPageCacheStore } from "/app/.kamski/page-cache.ts";',
    );
    expect(source).toContain(
      "async function invalidateDeclaredPageCache(tags: readonly string[]): Promise<void> {",
    );
    const withEndpoints = entryWith([{ pattern: "/", file: "index.tsx" }], {
      endpointsFiles: ["health.ts"],
    });
    expect(withEndpoints).toContain("assertDeclaredInvalidation({ endpoints:");
    expect(withEndpoints).toContain("hasPages: true");
    expect(withEndpoints).toContain("invalidateCache: invalidateDeclaredPageCache,");
    expect(source).toContain(
      "if (cacheEntry !== undefined && mod.streaming !== true && requestMayUseCache(request, cacheEntry.declaration)) {",
    );
    expect(source).toContain(
      "const declaredTags = expandCacheTags(pattern, cacheEntry.declaration.tags, params);",
    );
    expect(source).toContain(
      "const declaredGenerations = store.tagGenerations === undefined ? undefined : await store.tagGenerations(declaredTags);",
    );
    expect(source).toContain(
      'const dynamicTags = outcome.kind === "props" ? outcome.cacheTags.filter((tag) => !declaredTags.includes(tag)) : [];',
    );
    expect(source).toContain(
      "await store.set(key, { meta: result.meta, page: result.page, title: result.title }, { tagGenerations, tags, ttlMs: cacheEntry.declaration.ttlMs });",
    );
  });
  it("imports and re-exports the root middleware when a middleware file exists", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }], {
      middlewareFile: "_middleware.ts",
    });
    expect(source).toContain('import middlewareFn from "/app/routes/_middleware.ts";');
    expect(source).toContain("export const middleware: Middleware | null = middlewareFn;");
  });
});
describe("serverEntrySource backend wiring", () => {
  it("emits a null executeBackend and an empty endpoint list without endpoints", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean; transport: string[] }[] = [];",
    );
    for (const expected of [
      "export async function executeBackend(_request: Request, _execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response | null> {",
      "sharedCtx ??= Object.freeze({ site: resolveSite(siteDeclaration, platformSource?.env) });",
      'export function bindEnv(env: unknown, options?: { bindings?: unknown; production?: boolean; runtime?: "build" | "dev" | "node" | "test" | "workers" }): void {',
    ]) {
      expect(source).toContain(expected);
    }
    expect(source).toContain("endpointCount: endpointList.length,");
    expect(source).toContain("  hasLoad,");
  });
  it("wires endpoints, the shared ctx, and the conflict check when endpoints exist", () => {
    const source = serverEntryWith({
      endpointsFiles: ["health.ts", "users.ts"],
      pages: [{ pattern: "/", file: "index.tsx" }],
      serverFile: "/app/kamski.server.ts",
    });
    expect(source).toContain('import * as appServer from "/app/kamski.server.ts";');
    expect(source).toContain("deepFreezePlain,");
    expect(source).toContain("const attached = attachJobQueue({");
    expect(source).toContain("bindingSource: { ...((source.env ?? {})");
    expect(source).toContain("sharedCtx = deepFreezePlain(attached.ctx) as unknown as AppCtx;");
    expect(source).toContain("export async function drainJobs(): Promise<void> {");
    expect(source).toContain(
      "let jobQueueRuntime: { drain: (() => Promise<void>) | null } | null = null;",
    );
    expect(source).toContain("await jobQueueRuntime?.drain?.();");
    expect(source).toContain(
      'import { createRouteEntries, type DiscoveredEndpoint } from "@kamski-js/backend/internal";',
    );
    expect(source).toContain(
      'import { dispatchRequest, dispatchSocket, type SocketDispatchResult, type SocketTransport } from "@kamski-js/backend";',
    );
    expect(source).toContain('import endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import endpoint1 from "/app/endpoints/users.ts";');
    expect(source).toContain('assertNoEndpointConflicts(["/"], backendRoutes);');
    expect(source).toContain("return dispatchRequest(backendRoutes, request, {");
    expect(source).toContain(
      "const created: unknown = await serverDeclaration.createCtx(platform as never);",
    );
    expect(source).toContain(
      'export function bindEnv(env: unknown, options?: { bindings?: unknown; production?: boolean; runtime?: "build" | "dev" | "node" | "test" | "workers" }): void {',
    );
    expect(source).toContain("ctxPromise = (async (): Promise<AppCtx> => {");
  });
});
describe("serverEntrySource load wiring", () => {
  it("runs load through resolveLoadOutcome and reports static skips with notes", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      'const ctx = requestCtx(await ensureCtx(), request, runtime ? { transport: "page" } : { registerAfter: "unavailable", transport: "static" });\n  const value: unknown = await withRequestSpan(request, "http.handler", { route: pattern, transport: runtime ? "page" : "static" }, async () => (mod.load as LoadFunction<unknown, string, Record<string, unknown>>)({ ctx, locale, params, pathname: url.pathname, request, searchParams }));',
    );
    expect(source).toContain(
      "return expandStaticPaths(pattern, await mod.getStaticPaths({ ctx: await ensureCtx(), locale }));",
    );
    expect(source).toContain("return resolveLoadOutcome(pattern, value);");
    expect(source).toContain("redirects cannot be represented in static output");
    expect(source).toContain("returned notFound(); the page was skipped in static output");
  });
});
describe("loaderEntrySource", () => {
  it("mounts islands only by default", () => {
    const source = loaderEntrySource("/fw/client/client.ts");
    expect(source).toContain('import { mountIslands } from "/fw/client/islands.ts";');
    expect(source).toContain("await mountIslands();");
    expect(source).not.toContain("installClientNavigation");
  });
  it("installs navigation with the route table when routes are given", () => {
    const source = loaderEntrySource("/fw/client/client.ts", {
      lang: "en",
      routes: [
        {
          layout: "/",
          navigation: "spa",
          pattern: "/app",
          render: "client",
          src: "/assets/pages/app.js",
        },
      ],
      title: "App",
    });
    expect(source).toContain('import { installClientNavigation } from "/fw/client/navigation.ts";');
    expect(source).toContain(
      'installClientNavigation({ routes: [{"layout":"/","navigation":"spa","pattern":"/app","render":"client","src":"/assets/pages/app.js"}], lang: "en", title: "App" });',
    );
    expect(source).toContain("await mountIslands();");
  });

  it("carries the i18n shape when declared", () => {
    const source = loaderEntrySource("/fw/client/client.ts", {
      i18n: { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false },
      lang: "en",
      routes: [],
      title: "App",
    });
    expect(source).toContain(
      'i18n: {"defaultLocale":"en","locales":["en","ja"],"prefixDefaultLocale":false}',
    );
  });

  it("carries the page messages when declared", () => {
    const source = loaderEntrySource("/fw/client/client.ts", {
      lang: "en",
      pageMessages: { defaultLocale: "en", messages: { ja: { loading: "読み込み中" } } },
      routes: [],
      title: "App",
    });
    expect(source).toContain(
      'pageMessages: {"defaultLocale":"en","messages":{"ja":{"loading":"読み込み中"}}}',
    );
  });

  it("passes the generated image manifest to navigation and islands", () => {
    const source = loaderEntrySource("/fw/client/client.ts", {
      imageManifestFile: "/app/.kamski/images.ts",
      lang: "en",
      routes: [],
      title: "App",
    });
    expect(source).toContain('import { imageManifest } from "/app/.kamski/images.ts";');
    expect(source).toContain("imageManifest });");
    expect(source).toContain("await mountIslands({ imageManifest });");
    const islandsOnly = loaderEntrySource("/fw/client/client.ts", {
      imageManifestFile: "/app/.kamski/images.ts",
    });
    expect(islandsOnly).toContain("await mountIslands({ imageManifest });");
    expect(islandsOnly).not.toContain("installClientNavigation");
  });

  it("omits island mounting when the app has no islands", () => {
    const source = loaderEntrySource("/fw/client/client.ts", {
      lang: "en",
      mountIslands: false,
      routes: [],
      title: "App",
    });
    expect(source).not.toContain("mountIslands");
    expect(source).toContain("installClientNavigation");
  });

  it("produces the exact default source", () => {
    expect(loaderEntrySource("/fw/client/client.ts")).toBe(
      [
        "// Loader entry generated by kamski build. Type checking happens in the user project.",
        'import { mountIslands } from "/fw/client/islands.ts";',
        "await mountIslands();",
        "",
      ].join("\n"),
    );
  });
});

describe("pageEntrySource", () => {
  it("re-exports the page component and declaration", () => {
    expect(pageEntrySource("/app/routes/app.tsx")).toBe(
      [
        "// Page entry generated by kamski build. Type checking happens in the user project.",
        'import * as mod from "/app/routes/app.tsx";',
        "export default mod.default;",
        "export const page = mod.page;",
        "",
      ].join("\n"),
    );
  });
});

describe("pageEntrySource layout declarations", () => {
  it("imports declaring layouts and exports them in chain order", () => {
    expect(
      pageEntrySource("/app/routes/app/halls.tsx", [
        "/app/routes/_layout.tsx",
        "/app/routes/app/_layout.tsx",
      ]),
    ).toBe(
      [
        "// Page entry generated by kamski build. Type checking happens in the user project.",
        'import * as mod from "/app/routes/app/halls.tsx";',
        'import { layout as layout0 } from "/app/routes/_layout.tsx";',
        'import { layout as layout1 } from "/app/routes/app/_layout.tsx";',
        "export default mod.default;",
        "export const page = mod.page;",
        "export const layouts = [layout0, layout1];",
        "",
      ].join("\n"),
    );
  });
});

describe("serverEntrySource declaration validation", () => {
  it("validates every page module's declarations when the entry loads", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain("assertRouteModuleDeclarations,");
    expect(source).toContain("assertRouteModuleDeclarations(pattern, mod);");
  });

  it("exports the declaration summary of every page", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "export const pageDeclarations: Record<string, PageDeclarationSummary> = {};",
    );
    expect(source).toContain(
      'pageDeclarations[pattern] = { render: mod.render ?? "static", ...(mod.navigation === undefined ? {} : { navigation: mod.navigation }), ...(mod.prefetch === undefined ? {} : { prefetch: mod.prefetch }), ...(mod.sitemap === undefined ? {} : { sitemap: mod.sitemap }) };',
    );
  });
});

describe("serverEntryTypesSource", () => {
  it("declares every bundle export from the framework entry contracts", () => {
    const source = serverEntryTypesSource("/fw/internal.js");
    expect(source).toContain(
      'import type { RuntimeEntry, ServerEntryModule } from "/fw/internal.js";',
    );
    expect(source).toContain('export const bindEnv: NonNullable<ServerEntryModule["bindEnv"]>;');
    expect(source).toContain(
      'export const enumerateStaticPaths: ServerEntryModule["enumerateStaticPaths"];',
    );
    expect(source).toContain('export const executeBackend: ServerEntryModule["executeBackend"];');
    expect(source).toContain('export const getCtx: NonNullable<RuntimeEntry["getCtx"]>;');
    expect(source).toContain('export const hooks: ServerEntryModule["hooks"];');
    expect(source).toContain('export const islandTriggers: ServerEntryModule["islandTriggers"];');
    expect(source).not.toContain("invalidatePageCache");
    expect(source).toContain(
      'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    );
  });
});

describe("serverEntrySource CSP nonce wiring", () => {
  it("generates the streaming nonce in the framework and rejects a legacy cspNonce export", () => {
    const withServer = serverEntrySource(serverFileEntryArgs);
    expect(withServer).toContain('if (Reflect.get(appServer, "cspNonce") !== undefined) {');
    expect(withServer).toContain(
      'throw new Error("kamski server file cspNonce is no longer used; the framework generates the CSP nonce and the policy is declared with csp in kamski.config.ts");',
    );
    expect(withServer).toContain("  generateCspNonce,");
    expect(withServer).toContain(
      "const scriptNonce = config.csp === false ? undefined : generateCspNonce();",
    );
    expect(withServer).toContain("...(scriptNonce === undefined ? {} : { scriptNonce })");
    expect(withServer).toContain("...(scriptNonce === undefined ? {} : { nonce: scriptNonce })");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutServer).not.toContain('Reflect.get(appServer, "cspNonce")');
    expect(withoutServer).toContain(
      "const scriptNonce = config.csp === false ? undefined : generateCspNonce();",
    );
  });
});
