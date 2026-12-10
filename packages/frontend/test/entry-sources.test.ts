import { describe, expect, it } from "vite-plus/test";
import {
  loaderEntrySource,
  serverEntrySource,
  serverEntryTypesSource,
} from "../src/build/server-entry.ts";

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

const serverFileEntryArgs = {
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
};

describe("serverEntrySource markdown pages", () => {
  it("imports markdown sources raw and synthesizes modules with markdownRoute", () => {
    const source = entryWith([
      { pattern: "/guide", file: "guide.md", markdown: true },
      { pattern: "/", file: "index.tsx" },
    ]);
    expect(source).toContain('import mdSrc0 from "/app/routes/guide.md?raw";');
    expect(source).toContain('"/guide": markdownRoute(mdSrc0, "guide.md"),');
    expect(source).toContain('import * as mod1 from "/app/routes/index.tsx";');
    expect(source).toContain('"/": routeModule<AppCtx>(mod1),');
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
    expect(source).toContain('if (mod.mode !== "ssr") return { skipped: true };');
    expect(source).toContain("...(request === undefined ? {} : { request })");
  });

  it("wires the server file hooks into the entry and the dispatcher call", () => {
    const withServer = serverEntrySource(serverFileEntryArgs);
    expect(withServer).toContain('throw new Error("kamski server file hooks must be an object");');
    expect(withServer).toContain("...(hooks === null ? {} : { hooks }),");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutServer).toContain("export const hooks: RuntimeHooks<AppCtx> | null = null;");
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
    expect(source).toContain('"/500": routeModule<AppCtx>(mod1),');
    expect(source).toContain('import * as mod1 from "/app/routes/_500.tsx";');
  });

  it("wires the declared page cache into the runtime renderer", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    );
    expect(source).toContain(
      'import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache } from "/app/.kamski/page-cache.ts";',
    );
    expect(source).toContain("export { invalidatePageCache };");
    expect(source).toContain("if (cacheDecl !== undefined && requestMayUseCache(request)) {");
    expect(source).toContain(
      "await ensurePageCacheStore().set(key, result, { tags: cacheDecl.tags, ttlMs: cacheDecl.ttlMs });",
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
    expect(source).toContain("export const middleware: Middleware | null = middlewareFn;");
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
    expect(source).toContain("const sharedCtx: AppCtx = Object.freeze({});");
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
    expect(source).toContain("ctxPromise = Promise.resolve()");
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
    expect(source).toContain(
      "return expandStaticPaths(pattern, await mod.getStaticPaths({ ctx: await ensureCtx() }));",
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

  it("produces the exact default source", () => {
    expect(loaderEntrySource("/fw/client.ts")).toBe(
      [
        "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
        'import { mountIslands } from "/fw/client.ts";',
        "await mountIslands();",
        "",
      ].join("\n"),
    );
  });

  it("produces the exact navigation source", () => {
    expect(loaderEntrySource("/fw/client.ts", { navigation: true })).toBe(
      [
        "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
        'import { installClientNavigation, mountIslands } from "/fw/client.ts";',
        "installClientNavigation();",
        "await mountIslands();",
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

  it("exports the effective mode of every page", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain("export const pageModes: Record<string, RenderMode> = {};");
    expect(source).toContain('pageModes[pattern] = mod.mode ?? "ssg";');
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
    expect(source).toContain("export function invalidatePageCache(tags: string[]): Promise<void>;");
    expect(source).toContain(
      'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    );
  });
});

describe("serverEntrySource cspNonce wiring", () => {
  it("wires the server file cspNonce into the streaming render", () => {
    const withServer = serverEntrySource(serverFileEntryArgs);
    expect(withServer).toContain(
      'throw new Error("kamski server file cspNonce must be a function");',
    );
    expect(withServer).toContain(
      "const scriptNonce = cspNonce === null ? undefined : cspNonce(request);",
    );
    expect(withServer).toContain("...(scriptNonce === undefined ? {} : { scriptNonce })");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(withoutServer).toContain(
      "const cspNonce: ((request: Request) => string | undefined) | null = null;",
    );
    expect(withoutServer).toContain(
      "const scriptNonce = cspNonce === null ? undefined : cspNonce(request);",
    );
  });
});
