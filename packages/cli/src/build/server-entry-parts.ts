import { join } from "node:path";
import {
  moduleImportLines,
  pluginServerLines,
  type PageModuleDescriptor,
  type PluginServerDescriptor,
} from "./generated-sources.ts";
import { pageCacheImportLine } from "./page-cache-source.ts";
import { toPosix } from "./shared.ts";

export interface ServerEntryArgs {
  appFile: string | null;
  dev?: boolean | undefined;
  endpointsAbsDir: string;
  endpointsFiles: readonly string[];
  errorFile: string | null;
  feedsAbsDir?: string | undefined;
  feedsFiles?: readonly string[] | undefined;
  frameworkInternal: string;
  frameworkMarkdown: string;
  generation?: string | undefined;
  imagesManifestFile?: string | undefined;
  islandFiles: readonly string[];
  islandsAbsDir: string;
  layouts: readonly { file: string; pattern: string }[];
  markdownFile?: string | null | undefined;
  maxBodyBytes?: number | undefined;
  middlewareFile?: string | null | undefined;
  notfoundFile: string | null;
  openapi: { title: string; version: string } | null;
  pageMessages?:
    | { defaultLocale: string; messages: Record<string, Record<string, string>> }
    | undefined;
  pageCacheFile: string;
  pages: readonly {
    file: string;
    markdown?: boolean | undefined;
    markdownFiles?: Record<string, string> | undefined;
    markdownI18n?: { defaultLocale: string; missingContent: "fallback" | "notFound" } | undefined;
    pattern: string;
  }[];
  plugins?: readonly PluginServerDescriptor[] | undefined;
  root: string;
  routesDir: string;
  serverFile: string | null;
  site?: string | undefined;
  siteOverrideEnv?: string | undefined;
}

export function serverEntryContext(args: ServerEntryArgs) {
  const modules: PageModuleDescriptor[] = args.pages.map((page) => ({
    file: page.file,
    key: page.pattern,
    ...(page.markdown === undefined ? {} : { markdown: page.markdown }),
    ...(page.markdownFiles === undefined ? {} : { markdownFiles: page.markdownFiles }),
    ...(page.markdownI18n === undefined ? {} : { markdownI18n: page.markdownI18n }),
  }));
  if (args.errorFile !== null) {
    modules.push({ file: args.errorFile, key: "/500" });
  }
  if (args.notfoundFile !== null) {
    modules.push({ file: args.notfoundFile, key: "/404" });
  }
  const hasEndpoints = args.endpointsFiles.length > 0;
  const hasServer = args.serverFile !== null;
  const feedsFiles = args.feedsFiles ?? [];
  const feedsAbsDir = args.feedsAbsDir ?? join(args.root, "feeds");
  const imagesManifestFile =
    args.imagesManifestFile ?? join(args.root, ".kamski", "internal", "images.ts");
  const plugins = args.plugins ?? [];
  const hasPlugins = plugins.length > 0;
  const hasMarkdown = modules.some((mod) => mod.markdown === true);
  const siteParts: string[] = [];
  if (args.site !== undefined) {
    siteParts.push(`site: ${JSON.stringify(args.site)}`);
  }
  if (args.siteOverrideEnv !== undefined) {
    siteParts.push(`siteOverrideEnv: ${JSON.stringify(args.siteOverrideEnv)}`);
  }
  const frameworkImports = [
    "assertDeclaredInvalidation",
    "assertLayoutDeclaration",
    "assertNoEndpointConflicts",
    "assertRouteModuleDeclarations",
    "cacheKeyFor",
    "composePage",
    ...(hasPlugins ? ["composePluginHooks", "composePluginMiddleware"] : []),
    "effectiveNavigation",
    "expandCacheTags",
    "expandStaticPaths",
    "generateCspNonce",
    "layoutPatternsFor",
    "normalizePageCache",
    "pageMessageText",
    "renderPage",
    "renderPageResolved",
    "renderPageStream",
    "requestCtx",
    "withRequestSpan",
    "requestMayUseCache",
    "resolveLoadOutcome",
    ...(hasPlugins ? ["resolveServerPlugin"] : []),
    "resolveSite",
    "responseMayBeCached",
    "routeModule",
    "triggerToString",
    "validatePageInput",
    "withMarkdownParams",
    "createTestPageCacheStore",
    "injectPlatformCtx",
    "platformSummary",
    "resolveServerPlatform",
    ...(hasServer ? ["assertServerDeclaration", "attachJobQueue", "deepFreezePlain"] : []),
    "createMemoryPageCacheStore",
    "createPrefixedPageCacheStore",
    "resolvePageCacheStore",
    ...(feedsFiles.length > 0 ? ["assertFeedDefinition", "renderFeed"] : []),
  ].toSorted((a, b) => {
    const order = [
      "assertDeclaredInvalidation",
      "assertFeedDefinition",
      "renderFeed",
      "assertLayoutDeclaration",
      "assertNoEndpointConflicts",
      "assertRouteModuleDeclarations",
      "assertServerDeclaration",
      "attachJobQueue",
      "cacheKeyFor",
      "composePage",
      "composePluginHooks",
      "composePluginMiddleware",
      "createPrefixedPageCacheStore",
      "createMemoryPageCacheStore",
      "createTestPageCacheStore",
      "deepFreezePlain",
      "createMemoryPageCacheStore",
      "createTestPageCacheStore",
      "injectPlatformCtx",
      "platformSummary",
      "resolveServerPlatform",
      "effectiveNavigation",
      "expandCacheTags",
      "expandStaticPaths",
      "generateCspNonce",
      "layoutPatternsFor",
      "normalizePageCache",
      "renderPage",
      "renderPageResolved",
      "renderPageStream",
      "requestCtx",
      "withRequestSpan",
      "withRequestSpan",
      "requestMayUseCache",
      "resolveLoadOutcome",
      "resolvePageCacheStore",
      "resolveServerPlugin",
      "resolveSite",
      "responseMayBeCached",
      "routeModule",
      "triggerToString",
      "validatePageInput",
      "withMarkdownParams",
    ];
    return order.indexOf(a) - order.indexOf(b);
  });
  return {
    feedsAbsDir,
    feedsFiles,
    frameworkImports,
    hasEndpoints,
    hasMarkdown,
    hasPlugins,
    hasServer,
    imagesManifestFile,
    modules,
    plugins,
    siteParts,
  };
}

export function serverEntryImportLines(
  args: ServerEntryArgs,
  context: ReturnType<typeof serverEntryContext>,
): string[] {
  const {
    feedsAbsDir,
    feedsFiles,
    frameworkImports,
    hasEndpoints,
    hasMarkdown,
    hasServer,
    imagesManifestFile,
    modules,
    plugins,
  } = context;
  const lines: string[] = [
    "// Server entry generated by kamski build. Type checking happens in the user project.",
    'import { h, type ComponentType, type VNode } from "preact";',
    "import {",
    ...frameworkImports.map((name) => `  ${name},`),
    "  type CtxOfDeclaration,",
    "  type DispatchHooks,",
    "  type ExpandedPath,",
    "  type FeedOutput,",
    "  type HealthDeclaration,",
    "  type KamskiConfig,",
    "  type Lifecycle,",
    "  type LoadFunction,",
    "  type Middleware,",
    "  type NormalizedPageCache,",
    "  type PageCacheStore,",
    "  type PageDeclarationSummary,",
    "  type PageMessages,",
    "  type RouteModule,",
    `} from ${JSON.stringify(toPosix(args.frameworkInternal))};`,
  ];
  if (hasMarkdown) {
    lines.push(
      `import { localizedMarkdownRoute, markdownRoute } from ${JSON.stringify(toPosix(args.frameworkMarkdown))};`,
    );
    if (args.markdownFile !== null && args.markdownFile !== undefined) {
      lines.push(`import directives from ${JSON.stringify(toPosix(args.markdownFile))};`);
    }
  }
  if (hasEndpoints) {
    lines.push(
      'import { createRouteEntries, type DiscoveredEndpoint } from "@kamski-js/backend/internal";',
      args.openapi === null
        ? 'import { dispatchRequest, dispatchSocket, type SocketDispatchResult, type SocketTransport } from "@kamski-js/backend";'
        : 'import { dispatchRequest, dispatchSocket, generateOpenApi, type SocketDispatchResult, type SocketTransport } from "@kamski-js/backend";',
    );
    for (const [index, file] of args.endpointsFiles.entries()) {
      lines.push(
        `import endpoint${index} from ${JSON.stringify(toPosix(join(args.endpointsAbsDir, file)))};`,
      );
    }
  }
  if (hasServer) {
    lines.push(`import * as appServer from ${JSON.stringify(toPosix(args.serverFile as string))};`);
  }
  if (args.appFile !== null) {
    lines.push(
      `import AppShell from ${JSON.stringify(toPosix(join(args.root, args.routesDir, args.appFile)))};`,
    );
  }
  for (const [index, layout] of args.layouts.entries()) {
    lines.push(
      `import * as Layout${index} from ${JSON.stringify(toPosix(join(args.root, args.routesDir, layout.file)))};`,
    );
  }
  lines.push(...moduleImportLines({ modules, root: args.root, routesDir: args.routesDir }));
  for (const [index, file] of args.islandFiles.entries()) {
    lines.push(
      `import isl${index} from ${JSON.stringify(toPosix(join(args.islandsAbsDir, file)))};`,
    );
  }
  for (const [index, file] of feedsFiles.entries()) {
    lines.push(`import feed${index} from ${JSON.stringify(toPosix(join(feedsAbsDir, file)))};`);
  }
  if (args.middlewareFile !== null && args.middlewareFile !== undefined) {
    lines.push(
      `import middlewareFn from ${JSON.stringify(toPosix(join(args.root, args.routesDir, args.middlewareFile)))};`,
    );
  }
  lines.push(
    `import { imageManifest } from ${JSON.stringify(toPosix(imagesManifestFile))};`,
    pageCacheImportLine(args.pageCacheFile),
    ...pluginServerLines(plugins),
  );
  return lines;
}

export function ensureCtxLines(hasServer: boolean, dev: boolean): string[] {
  const lines: string[] = [];
  if (hasServer) {
    lines.push(
      "function ensurePlatform(): ReturnType<typeof resolveServerPlatform> {",
      "  if (sharedPlatform !== undefined) return sharedPlatform;",
      "  const source = platformSource ?? defaultPlatformSource();",
      "  sharedPlatform = resolveServerPlatform(serverDeclaration as never, {",
      "    ...(source.bindings === undefined ? {} : { bindings: source.bindings }),",
      "    env: source.env,",
      "    production: source.production,",
      "    runtime: source.runtime,",
      "    site: resolveSite(siteDeclaration, source.env),",
      "  });",
      "  return sharedPlatform;",
      "}",
      "async function ensureCtx(): Promise<AppCtx> {",
      "  if (sharedCtx !== undefined) return sharedCtx;",
      "  if (ctxPromise === null) {",
      "    ctxPromise = (async (): Promise<AppCtx> => {",
      "    const platform = ensurePlatform();",
      "    const created: unknown = await serverDeclaration.createCtx(platform as never);",
      "    const injected = injectPlatformCtx(created, platform as never);",
      "    const jobs = (serverDeclaration as { jobs?: unknown }).jobs ?? null;",
      "    const source = platformSource ?? defaultPlatformSource();",
      "    const attached = attachJobQueue({",
      "      bindingSource: { ...((source.env ?? {}) as Record<string, unknown>), ...((source.bindings ?? {}) as Record<string, unknown>) },",
      "      ctx: injected,",
      "      ctxForJobs: async () => (await ensureCtx()) as unknown as Record<string, unknown>,",
      "      env: { ...(platform.env as Record<string, unknown>), ...(platform.bindings as Record<string, unknown>) },",
      "      jobs: jobs as never,",
      `      runtime: ${dev ? '"node"' : 'platform.runtime === "workers" ? "workers" : "node"'},`,
      "    });",
      "    jobQueueRuntime = attached.runtime;",
      "    sharedCtx = deepFreezePlain(attached.ctx) as unknown as AppCtx;",
      "    return sharedCtx;",
      "    })();",
      "  }",
      "  return ctxPromise;",
      "}",
    );
  } else {
    lines.push(
      "function ensurePlatform(): { clientEnv: Record<string, unknown> } {",
      "  return { clientEnv: {} };",
      "}",
      "async function ensureCtx(): Promise<AppCtx> {",
      "  sharedCtx ??= Object.freeze({ site: resolveSite(siteDeclaration, platformSource?.env) });",
      "  return sharedCtx;",
      "}",
    );
  }
  return lines;
}

export function testInstanceLines(hasServer: boolean): string[] {
  return [
    "export function getClientEnv(): Record<string, unknown> {",
    "  return ensurePlatform().clientEnv;",
    "}",
    "export async function createTestInstance(options: { bindings?: Record<string, unknown>; env?: Record<string, string | undefined>; now?: () => number; production?: boolean } = {}): Promise<{ clientEnv: Record<string, unknown>; ctx: AppCtx; pageCacheStore: PageCacheStore }> {",
    "  sharedPlatform = undefined;",
    "  sharedCtx = undefined;",
    "  ctxPromise = null;",
    "  jobQueueRuntime = null;",
    ...(hasServer ? ["  pageCacheStoreResolved = false;"] : []),
    "  bindEnv(options.env ?? {}, {",
    "    ...(options.bindings === undefined ? {} : { bindings: options.bindings }),",
    "    production: options.production ?? false,",
    '    runtime: "test",',
    "  });",
    "  const ctx = await ensureCtx();",
    hasServer
      ? "  const declaredStore = pageCacheStoreDeclaration === undefined ? createMemoryPageCacheStore() : resolvePageCacheStore(pageCacheStoreDeclaration, ensurePlatform());"
      : "  const declaredStore = createMemoryPageCacheStore();",
    '  const isolated = createPrefixedPageCacheStore(declaredStore, "test:" + crypto.randomUUID() + ":");',
    "  const pageCacheStore = createTestPageCacheStore(isolated, options.now ?? Date.now);",
    "  bindPageCacheStore(pageCacheStore);",
    ...(hasServer ? ["  pageCacheStoreResolved = true;"] : []),
    "  return { clientEnv: ensurePlatform().clientEnv, ctx, pageCacheStore };",
    "}",
  ];
}
