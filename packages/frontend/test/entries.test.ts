import { describe, expect, it } from "vite-plus/test";
import { clientModuleSource } from "../src/build/client-module.ts";
import { loaderEntrySource, routeTypesSource, serverEntrySource } from "../src/build/entries.ts";

function entryWith(pages: { pattern: string; file: string; markdown?: boolean }[]): string {
  return serverEntrySource({
    appFile: null,
    backendRouteTable: null,
    backendDispatch: null,
    backendIndex: null,
    endpointsAbsDir: "/app/endpoints",
    endpointsFiles: [],
    errorFile: null,
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    frameworkInternal: "/fw/internal.ts",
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

describe("serverEntrySource markdown pages", () => {
  it("imports markdown sources raw and synthesizes modules with markdownRoute", () => {
    const source = entryWith([
      { pattern: "/guide", file: "guide.md", markdown: true },
      { pattern: "/", file: "index.tsx" },
    ]);
    expect(source).toContain('import mdSrc0 from "/app/routes/guide.md?raw";');
    expect(source).toContain('"/guide": markdownRoute(mdSrc0, "guide.md"),');
    expect(source).toContain('import * as mod1 from "/app/routes/index.tsx";');
    expect(source).toContain('"/": mod1 as unknown as RouteModule,');
  });

  it("composes pages through composePage and passes slots and data to layouts", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "composePage(mod.default, { ...props, params, ...(request === undefined ? {} : { request }) }, layoutChain.length > 0)",
    );
    expect(source).toContain("{ params, slots: composed.slots, data: mod.data }");
  });
});

describe("serverEntrySource runtime wiring", () => {
  it("exports a null middleware and the runtime functions without a middleware file", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain("export const middleware: Middleware | null = null;");
    expect(source).toContain("export async function renderRuntimeRoute(");
    expect(source).toContain("if (mod.prerender !== false) return { skipped: true };");
    expect(source).toContain("...(request === undefined ? {} : { request })");
  });

  it("wires the server file hooks into the entry and the dispatcher call", () => {
    const withServer = serverEntrySource({
      appFile: null,
      backendRouteTable: "/be/route-table.ts",
      backendDispatch: "/be/dispatch.ts",
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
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
    expect(withServer).toContain('throw new Error("kamski server file hooks must be an object");');
    expect(withServer).toContain("...(hooks === null ? {} : { hooks }),");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutServer).toContain("export const hooks: RuntimeHooks | null = null;");
  });

  it("generates the OpenAPI document in the entry when openapi is enabled", () => {
    const source = serverEntrySource({
      appFile: null,
      backendRouteTable: "/be/route-table.ts",
      backendDispatch: "/be/dispatch.ts",
      backendIndex: "/be/index.ts",
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: { title: "My API", version: "1.0.0" },
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).toContain('import { generateOpenApi } from "/be/index.ts";');
    expect(source).toContain(
      'generateOpenApi(backendRoutes, {"title":"My API","version":"1.0.0"});',
    );
    const disabled = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(disabled).toContain(
      "export const openApiDocument: Record<string, unknown> | null = null;",
    );
    expect(() =>
      serverEntrySource({
        appFile: null,
        backendRouteTable: "/be/route-table.ts",
        backendDispatch: "/be/dispatch.ts",
        backendIndex: null,
        endpointsAbsDir: "/app/endpoints",
        endpointsFiles: ["health.ts"],
        errorFile: null,
        frameworkInternal: "/fw/internal.ts",
        islandFiles: [],
        islandsAbsDir: "/app/islands",
        layouts: [],
        notfoundFile: null,
        openapi: { title: "My API", version: "1.0.0" },
        pages: [{ pattern: "/", file: "index.tsx" }],
        root: "/app",
        routesDir: "routes",
        serverFile: null,
      }),
    ).toThrow("backend index module is required when openapi is enabled with endpoints");
  });

  it("registers the _500 page as the /500 module when an error file exists", () => {
    const source = serverEntrySource({
      appFile: null,
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: "_500.tsx",
      frameworkInternal: "/fw/internal.ts",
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
    expect(source).toContain('"/500": mod1 as unknown as RouteModule,');
    expect(source).toContain('import * as mod1 from "/app/routes/_500.tsx";');
  });

  it("wires the declared page cache into the runtime renderer", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    );
    expect(source).toContain("export function invalidatePageCache(tags: string[]): void {");
    expect(source).toContain("if (cacheDecl !== undefined && requestMayUseCache(request)) {");
    expect(source).toContain(
      "pageCache.set(key, result, { now: Date.now(), tags: cacheDecl.tags, ttlMs: cacheDecl.ttlMs });",
    );
  });

  it("imports and re-exports the root middleware when a middleware file exists", () => {
    const source = serverEntrySource({
      appFile: null,
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      middlewareFile: "_middleware.ts",
      notfoundFile: null,
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).toContain('import middlewareFn from "/app/routes/_middleware.ts";');
    expect(source).toContain(
      "export const middleware: Middleware | null = middlewareFn as unknown as Middleware;",
    );
  });
});

describe("serverEntrySource backend wiring", () => {
  it("emits a null executeBackend and an empty endpoint list without endpoints", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "export const endpointList: { file: string; method: string; path: string }[] = [];",
    );
    expect(source).toContain(
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
    );
    expect(source).toContain("const sharedCtx: Record<string, unknown> = {};");
    expect(source).toContain("export function bindEnv(_env: unknown): void {");
    expect(source).toContain("endpointCount: endpointList.length,");
    expect(source).toContain(
      "hasLoad: Object.values(modules).some((mod) => mod.load !== undefined),",
    );
  });

  it("wires endpoints, the shared ctx, and the conflict check when endpoints exist", () => {
    const source = serverEntrySource({
      appFile: null,
      backendRouteTable: "/be/route-table.ts",
      backendDispatch: "/be/dispatch.ts",
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts", "users.ts"],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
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
    expect(source).toContain('import * as appServer from "/app/kamski.server.ts";');
    expect(source).toContain(
      'import { createRouteEntries, type DiscoveredEndpoint } from "/be/route-table.ts";',
    );
    expect(source).toContain('import { dispatchRequest } from "/be/dispatch.ts";');
    expect(source).toContain('import endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import endpoint1 from "/app/endpoints/users.ts";');
    expect(source).toContain('assertNoEndpointConflicts(["/"], backendRoutes);');
    expect(source).toContain("return dispatchRequest(backendRoutes, request, {");
    expect(source).toContain('throw new Error("kamski server file must export createCtx");');
    expect(source).toContain("export function bindEnv(env: unknown): void {");
    expect(source).toContain(
      "ctxPromise = Promise.resolve().then(() => (createCtxFactory as (env: unknown) => unknown)(workerEnv));",
    );
  });

  it("rejects endpoints without backend modules", () => {
    expect(() =>
      serverEntrySource({
        appFile: null,
        backendRouteTable: null,
        backendDispatch: null,
        backendIndex: null,
        endpointsAbsDir: "/app/endpoints",
        endpointsFiles: ["health.ts"],
        errorFile: null,
        frameworkInternal: "/fw/internal.ts",
        islandFiles: [],
        islandsAbsDir: "/app/islands",
        layouts: [],
        notfoundFile: null,
        openapi: null,
        pages: [],
        root: "/app",
        routesDir: "routes",
        serverFile: null,
      }),
    ).toThrow("backend modules are required when endpoints exist");
  });
});

describe("serverEntrySource load wiring", () => {
  it("runs load through resolveLoadOutcome and reports static skips with notes", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "const value: unknown = await mod.load({ ctx: await ensureCtx(), params, request });",
    );
    expect(source).toContain("return resolveLoadOutcome(pattern, value);");
    expect(source).toContain("redirects cannot be represented in static output");
    expect(source).toContain("returned notFound(); the page was skipped in static output");
  });
});

describe("loaderEntrySource", () => {
  it("mounts islands only by default", () => {
    const source = loaderEntrySource("/fw/client.ts");
    expect(source).toContain('import { mountIslands } from "/fw/client.ts";');
    expect(source).toContain("await mountIslands();");
    expect(source).not.toContain("installClientNavigation");
  });

  it("installs client navigation when enabled", () => {
    const source = loaderEntrySource("/fw/client.ts", { navigation: true });
    expect(source).toContain(
      'import { installClientNavigation, mountIslands } from "/fw/client.ts";',
    );
    expect(source).toContain("installClientNavigation();");
    expect(source).toContain("await mountIslands();");
  });

  it("treats navigation: false like the default", () => {
    const source = loaderEntrySource("/fw/client.ts", { navigation: false });
    expect(source).not.toContain("installClientNavigation");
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
          path: "/api/health",
        },
        {
          absPath: "/app/endpoints/echo.ts",
          key: "POST /api/echo",
          method: "POST",
          path: "/api/echo",
        },
      ],
    });
    expect(source).toContain(
      'import { createApiClient, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
    );
    expect(source).toContain('import type endpoint0 from "/app/endpoints/health.ts";');
    expect(source).toContain('import type endpoint1 from "/app/endpoints/echo.ts";');
    expect(source).toContain('"GET /api/health": typeof endpoint0;');
    expect(source).toContain('"POST /api/echo": typeof endpoint1;');
    expect(source).toContain('{ key: "POST /api/echo", method: "POST", path: "/api/echo" },');
    expect(source).toContain(
      "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    );
  });

  it("generates an empty client for an app without endpoints", () => {
    const source = clientModuleSource({ endpoints: [] });
    expect(source).toContain("export interface EndpointMap {\n}");
    expect(source).toContain("return createApiClient<EndpointMap>([");
  });
});

describe("routeTypesSource", () => {
  it("declares route paths and per-pattern params", () => {
    const source = routeTypesSource({
      pages: [{ pattern: "/" }, { pattern: "/blog/[slug]" }, { pattern: "/docs/[...rest]" }],
    });
    expect(source).toBe(
      [
        "// kamski build が生成するルート型。手で編集しない。",
        'declare module "*.md?raw" {',
        "  const source: string;",
        "  export default source;",
        "}",
        "",
        'declare module "@kamski-js/frontend/routes" {',
        '  export type RoutePath = "/" | "/blog/[slug]" | "/docs/[...rest]";',
        "  export interface RouteParamsMap {",
        '    "/": Record<string, never>;',
        '    "/blog/[slug]": { "slug": string };',
        '    "/docs/[...rest]": { "rest": string };',
        "  }",
        "  export type RouteParams<P extends RoutePath> = RouteParamsMap[P];",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("falls back to never for empty route sets", () => {
    const source = routeTypesSource({ pages: [] });
    expect(source).toContain("export type RoutePath = never;");
  });
});

describe("routeTypesSource malformed patterns", () => {
  it("joins multiple params and treats malformed segments as literals", () => {
    const source = routeTypesSource({
      pages: [
        { pattern: "/a/[x]/[y]" },
        { pattern: "/[...rest" },
        { pattern: "/[abc" },
        { pattern: "/abc]" },
      ],
    });
    expect(source).toContain('"/a/[x]/[y]": { "x": string; "y": string };');
    expect(source).toContain('"/[...rest": Record<string, never>;');
    expect(source).toContain('"/[abc": Record<string, never>;');
    expect(source).toContain('"/abc]": Record<string, never>;');
  });
});
