import { join } from "node:path";
import type { OpenApiOptions } from "@kamski-js/core";
import { islandNameFromFile } from "@kamski-js/frontend/internal/build";
import { posixPath, quotedPath } from "./posix-path.ts";

export function feedsSource(feedsFiles: string[]): string[] {
  if (feedsFiles.length === 0) {
    return [
      "export async function renderFeeds(_config: KamskiConfig): Promise<{ path: string; xml: string }[]> {",
      "  return [];",
      "}",
    ];
  }
  return [
    "const feedDefinitions = [",
    ...feedsFiles.map((file, i) => `  assertFeedDefinition(feed${i}, ${JSON.stringify(file)}),`),
    "];",
    "export async function renderFeeds(config: KamskiConfig): Promise<{ path: string; xml: string }[]> {",
    "  const ctx = await ensureCtx();",
    "  const locales = config.i18n === undefined ? [config.lang] : config.i18n.locales;",
    "  const outputs = await Promise.all(locales.flatMap((locale) => feedDefinitions.map(async (definition) => renderFeed(definition, { ctx, locale }, config.i18n))));",
    "  return outputs;",
    "}",
  ];
}

export function hooksSource(hasServerFile: boolean, hasPlugins = false): string[] {
  if (!hasPlugins) {
    if (!hasServerFile) {
      return ["export const hooks: DispatchHooks<AppCtx> | null = null;"];
    }
    return [
      "export const hooks: DispatchHooks<AppCtx> | null = (serverDeclaration.hooks ?? null) as DispatchHooks<AppCtx> | null;",
    ];
  }
  const appHooks = hasServerFile
    ? "(serverDeclaration.hooks ?? null) as DispatchHooks<AppCtx> | null"
    : "null";
  return [
    `export const hooks: DispatchHooks<AppCtx> | null = composePluginHooks(pluginServerContributions.map((contribution) => contribution.hooks), ${appHooks});`,
  ];
}

export interface PluginServerRef {
  name: string;
  specifier: string;
  exportName: string;
  optionsJson: string | null;
}

export function pluginServerLines(refs: readonly PluginServerRef[]): string[] {
  if (refs.length === 0) {
    return [];
  }
  return [
    "const pluginServerContributions = [",
    ...refs.map(
      (ref, index) =>
        `  resolveServerPlugin(${JSON.stringify(ref.name)}, plugin${index}, ${ref.optionsJson ?? "undefined"}),`,
    ),
    "];",
    "export const middleware: Middleware | null = composePluginMiddleware(pluginServerContributions.map((contribution) => contribution.middleware), appMiddleware);",
  ];
}

export function healthSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return [
      "export const health: HealthDeclaration<AppCtx> | null = null;",
      "export const lifecycle: Lifecycle | null = null;",
      "export const jobs: JobsDeclaration<AppCtx> | null = null;",
    ];
  }
  return [
    "export const health: HealthDeclaration<AppCtx> | null = (serverDeclaration.health ?? null) as HealthDeclaration<AppCtx> | null;",
    "export const lifecycle: Lifecycle | null = serverDeclaration.lifecycle ?? health?.lifecycle ?? null;",
    "export const jobs: JobsDeclaration<AppCtx> | null = (serverDeclaration.jobs ?? null) as JobsDeclaration<AppCtx> | null;",
  ];
}

export function backendSource(args: {
  pages: { pattern: string }[];
  endpointsFiles: string[];
  openapi: OpenApiOptions | null;
  maxBodyBytes?: number | undefined;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [
      "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
      "  return null;",
      "}",
      "export async function executeSocket(): Promise<null> {",
      "  return null;",
      "}",
    ];
  }
  return [
    "const discoveredEndpoints: DiscoveredEndpoint[] = [",
    ...args.endpointsFiles.map(
      (file, i) => `  { endpoint: endpoint${i}, file: ${JSON.stringify(file)} },`,
    ),
    "];",
    "const backendRoutes = createRouteEntries(discoveredEndpoints);",
    `assertNoEndpointConflicts(${JSON.stringify(args.pages.map((page) => page.pattern))}, backendRoutes);`,
    "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean }[] =",
    "  discoveredEndpoints.map((found) => ({",
    "    file: found.file,",
    "    method: found.endpoint.method,",
    "    path: found.endpoint.path,",
    "    rateLimitRejectsMissingIp: (found.endpoint.rateLimits ?? []).some(",
    '      (rateLimit) => rateLimit.keyKind === "ip" && rateLimit.onMissingIp === "reject",',
    "    ),",
    "  }));",
    args.openapi === null
      ? "export const openApiDocument: Record<string, unknown> | null = null;"
      : `export const openApiDocument: Record<string, unknown> | null = generateOpenApi(backendRoutes, ${JSON.stringify(args.openapi)});`,
    "export async function executeBackend(request: Request): Promise<Response | null> {",
    "  ensurePageCacheStore();",
    "  return dispatchRequest(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    ...(args.maxBodyBytes === undefined ? [] : [`    maxBodyBytes: ${args.maxBodyBytes},`]),
    "    ...(hooks === null ? {} : { hooks }),",
    "  });",
    "}",
    "export async function executeSocket(request: Request, transport: SocketTransport) {",
    "  ensurePageCacheStore();",
    "  return dispatchSocket(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    transport,",
    "    ...(hooks === null ? {} : { hooks }),",
    "  });",
    "}",
  ];
}

export function discoveryEntrySource(
  endpointsFiles: readonly string[],
  endpointsAbsDir: string,
): string {
  const lines: string[] = [
    ...(endpointsFiles.length > 0
      ? [
          'import { bodyFieldShapes, declaredCsrfCookieName, declaredErrorInfo, declaredFileBytes, hasUndescribedBody, isMultipartBody, isSocketOutput, isSseOutput } from "@kamski-js/backend/internal";',
        ]
      : []),
    ...endpointsFiles.map(
      (file, i) => `import endpoint${i} from ${quotedPath(join(endpointsAbsDir, file))};`,
    ),
    "export const endpointList = [",
  ];
  for (const [i, file] of endpointsFiles.entries()) {
    lines.push(
      `  { csrfCookieName: declaredCsrfCookieName(endpoint${i}), declaredFileBytes: declaredFileBytes(endpoint${i}.input.body), ...declaredErrorInfo(endpoint${i}), fields: bodyFieldShapes(endpoint${i}.input.body), file: ${JSON.stringify(file)}, method: endpoint${i}.method, idempotent: endpoint${i}.idempotency !== undefined, webhook: endpoint${i}.webhook !== undefined, cors: endpoint${i}.cors === undefined ? null : { credentials: endpoint${i}.cors.credentials }, multipart: isMultipartBody(endpoint${i}.input.body), path: endpoint${i}.path, socket: isSocketOutput(endpoint${i}.output), sse: isSseOutput(endpoint${i}.output), undescribedBody: hasUndescribedBody(endpoint${i}.input.body) },`,
    );
  }
  lines.push("];");
  return `${lines.join("\n")}\n`;
}

export interface ServerModuleRef {
  key: string;
  file: string;
  markdown?: boolean;
  markdownFiles?: Record<string, string>;
  markdownI18n?: { defaultLocale: string; missingContent: "notFound" | "fallback" } | undefined;
}

export function moduleImportLines(args: {
  modules: readonly ServerModuleRef[];
  root: string;
  routesDir: string;
}): string[] {
  return args.modules.flatMap((mod, i) => {
    if (mod.markdown !== true) {
      return [`import * as mod${i} from ${quotedPath(join(args.root, args.routesDir, mod.file))};`];
    }
    if (mod.markdownFiles === undefined) {
      return [
        `import mdSrc${i} from ${JSON.stringify(`${posixPath(join(args.root, args.routesDir, mod.file))}?raw`)};`,
      ];
    }
    return Object.entries(mod.markdownFiles).map(
      ([locale, file]) =>
        `import mdSrc${i}_${locale.replaceAll(/[^A-Za-z0-9]/gu, "_")} from ${JSON.stringify(`${posixPath(join(args.root, args.routesDir, file))}?raw`)};`,
    );
  });
}

export function islandImportLines(islandFiles: readonly string[], islandsAbsDir: string): string[] {
  return islandFiles.map(
    (file, i) => `import isl${i} from ${quotedPath(join(islandsAbsDir, file))};`,
  );
}

export function islandValidationLines(islandFiles: readonly string[]): string[] {
  if (islandFiles.length === 0) {
    return [];
  }
  return [
    "const islandDefinitions: [string, unknown][] = [",
    ...islandFiles.map((file, i) => `  [${JSON.stringify(file)}, isl${i}],`),
    "];",
    "for (const [file, isl] of islandDefinitions) {",
    "  const definition: unknown =",
    '    (typeof isl === "object" || typeof isl === "function") && isl !== null',
    '      ? Reflect.get(isl, "definition")',
    "      : null;",
    '  if (typeof definition !== "object" || definition === null || typeof Reflect.get(definition, "component") !== "function") {',
    '    throw new TypeError(`island file "${file}" must default-export the result of defineIsland(...)`);',
    "  }",
    "}",
  ];
}

export function islandInfoLines(islandFiles: readonly string[]): string[] {
  return [
    "const islandInfo = new Map<object, IslandInfo>([",
    ...islandFiles.map((file, i) => {
      const name = islandNameFromFile(file);
      return `  [isl${i}.definition, { name: ${JSON.stringify(name)}, src: ${JSON.stringify(`/assets/islands/${name}.js`)} }],`;
    }),
    "]);",
  ];
}

export function islandTriggersLines(islandFiles: readonly string[]): string[] {
  return [
    "export const islandTriggers: Record<string, string> = {",
    ...islandFiles.map((file, i) => {
      const name = islandNameFromFile(file);
      return `  ${JSON.stringify(name)}: triggerToString(isl${i}.definition.trigger),`;
    }),
    "};",
  ];
}

export function modulesRecordLines(modules: readonly ServerModuleRef[]): string[] {
  return [
    "// Aggregation goes through routeModule. load and getStaticPaths are type-checked against the app Ctx, and the remaining declarations are validated at load time.",
    "const modules: Record<string, RouteModule> = {",
    ...modules.map((mod, i) => {
      if (mod.markdown !== true) {
        return `  ${JSON.stringify(mod.key)}: routeModule<AppCtx>(mod${i}),`;
      }
      if (mod.markdownFiles === undefined || mod.markdownI18n === undefined) {
        return `  ${JSON.stringify(mod.key)}: markdownRoute(mdSrc${i}, ${JSON.stringify(mod.file)}),`;
      }
      const sources = Object.entries(mod.markdownFiles)
        .map(
          ([locale, file]) =>
            `{ file: ${JSON.stringify(file)}, locale: ${JSON.stringify(locale)}, source: mdSrc${i}_${locale.replaceAll(/[^A-Za-z0-9]/gu, "_")} }`,
        )
        .join(", ");
      return `  ${JSON.stringify(mod.key)}: localizedMarkdownRoute([${sources}], ${JSON.stringify(mod.markdownI18n)}),`;
    }),
    "};",
    "export const pageDeclarations: Record<string, PageDeclarationSummary> = {};",
  ];
}

export function moduleInitLines(): string[] {
  return [
    "let hasLoad = false;",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  assertRouteModuleDeclarations(pattern, mod);",
    '  if (pattern !== "/404" && pattern !== "/500") {',
    '    pageDeclarations[pattern] = { render: mod.render ?? "static", ...(mod.navigation === undefined ? {} : { navigation: mod.navigation }), ...(mod.sitemap === undefined ? {} : { sitemap: mod.sitemap }) };',
    "  }",
    "  layoutChains.set(pattern, layoutPatternsFor(layoutPatterns, pattern).toReversed());",
    "  if (mod.cache !== undefined) {",
    String.raw`    pageCacheDecls.set(pattern, { declaration: normalizePageCache(pattern, mod.cache), keyPrefix: pageCacheGeneration + "\n" + pattern + "\n" });`,
    "  }",
    "  if (mod.load !== undefined) {",
    "    hasLoad = true;",
    "  }",
    "}",
  ];
}

export function layoutLines(layouts: readonly { pattern: string }[]): string[] {
  return [
    "const layoutComponents: Record<string, ComponentType<LayoutProps<never>>> = {",
    ...layouts.map((layout, i) => `  ${JSON.stringify(layout.pattern)}: Layout${i}.default,`),
    "};",
    "for (const [pattern, component] of Object.entries(layoutComponents)) {",
    '  if (typeof component !== "function") {',
    "    throw new TypeError(`layout ${pattern} must default-export a component function`);",
    "  }",
    "}",
    "const layoutDeclarationValues: Record<string, unknown> = {",
    ...layouts.map(
      (layout, i) => `  ${JSON.stringify(layout.pattern)}: Reflect.get(Layout${i}, "layout"),`,
    ),
    "};",
    "export const layoutDeclarations: Record<string, boolean> = {};",
    "for (const [pattern, value] of Object.entries(layoutDeclarationValues)) {",
    "  layoutDeclarations[pattern] = assertLayoutDeclaration(pattern, value);",
    "}",
    `const layoutPatterns: string[] = ${JSON.stringify(layouts.map((l) => l.pattern))};`,
    "const layoutChains = new Map<string, string[]>();",
  ];
}

export function middlewareLines(hasMiddleware: boolean, hasPlugins = false): string[] {
  const target = hasPlugins ? "appMiddleware" : "middleware";
  if (!hasMiddleware) {
    return [`${hasPlugins ? "const" : "export const"} ${target}: Middleware | null = null;`];
  }
  return [
    'if (typeof middlewareFn !== "function") {',
    '  throw new TypeError("middleware file must default-export the result of defineMiddleware((request, next) => ...)");',
    "}",
    `${hasPlugins ? "const" : "export const"} ${target}: Middleware | null = middlewareFn;`,
  ];
}

export function appShellLines(appFile: string | null): string[] {
  if (appFile === null) {
    return [];
  }
  return [
    'if (typeof AppShell !== "function") {',
    `  throw new TypeError(${JSON.stringify(`app file "${appFile}" must default-export a component function`)});`,
    "}",
  ];
}
