import { join } from "node:path";
import { toPosix } from "./shared.ts";

export interface PageModuleDescriptor {
  file: string;
  key: string;
  markdown?: boolean | undefined;
  markdownFiles?: Record<string, string> | undefined;
  markdownI18n?: { defaultLocale: string; missingContent: "fallback" | "notFound" } | undefined;
}

export interface PluginServerDescriptor {
  exportName: string;
  name: string;
  optionsJson: string | null;
  specifier: string;
}

function abs(root: string, routesDir: string, file: string): string {
  return toPosix(file.startsWith("/") ? file : join(root, routesDir, file));
}

function localeVar(index: number, locale: string): string {
  return `mdSrc${index}_${locale.replaceAll(/[^A-Za-z0-9_]/gu, "_")}`;
}

export function moduleImportLines(args: {
  modules: readonly PageModuleDescriptor[];
  root: string;
  routesDir: string;
}): string[] {
  const lines: string[] = [];
  for (const [index, mod] of args.modules.entries()) {
    if (mod.markdown === true) {
      if (mod.markdownFiles !== undefined && mod.markdownI18n !== undefined) {
        for (const [locale, file] of Object.entries(mod.markdownFiles)) {
          lines.push(
            `import ${localeVar(index, locale)} from ${JSON.stringify(`${abs(args.root, args.routesDir, file)}?raw`)};`,
          );
        }
      } else if (mod.markdownFiles === undefined) {
        lines.push(
          `import mdSrc${index} from ${JSON.stringify(`${abs(args.root, args.routesDir, mod.file)}?raw`)};`,
        );
      } else {
        for (const [locale, file] of Object.entries(mod.markdownFiles)) {
          lines.push(
            `import ${localeVar(index, locale)} from ${JSON.stringify(`${abs(args.root, args.routesDir, file)}?raw`)};`,
          );
        }
        lines.push(
          `import mdSrc${index} from ${JSON.stringify(`${abs(args.root, args.routesDir, mod.file)}?raw`)};`,
        );
      }
    } else {
      lines.push(
        `import * as mod${index} from ${JSON.stringify(abs(args.root, args.routesDir, mod.file))};`,
      );
    }
  }
  return lines;
}

export function modulesRecordLines(
  modules: readonly PageModuleDescriptor[],
  hasDirectives = false,
): string[] {
  const directivesArg = hasDirectives ? ", directives" : "";
  const lines = ["const modules: Record<string, RouteModule<AppCtx>> = {"];
  for (const [index, mod] of modules.entries()) {
    if (mod.markdown === true) {
      if (mod.markdownFiles !== undefined && mod.markdownI18n !== undefined) {
        const sources = Object.entries(mod.markdownFiles)
          .map(
            ([locale, file]) =>
              `{ file: ${JSON.stringify(file)}, locale: ${JSON.stringify(locale)}, source: ${localeVar(index, locale)} }`,
          )
          .join(", ");
        lines.push(
          `  ${JSON.stringify(mod.key)}: withMarkdownParams(${JSON.stringify(mod.key)}, localizedMarkdownRoute([${sources}], ${JSON.stringify(mod.markdownI18n)}${directivesArg})),`,
        );
      } else {
        lines.push(
          `  ${JSON.stringify(mod.key)}: withMarkdownParams(${JSON.stringify(mod.key)}, markdownRoute(mdSrc${index}, ${JSON.stringify(mod.file)}${directivesArg})),`,
        );
      }
    } else {
      lines.push(`  ${JSON.stringify(mod.key)}: routeModule<AppCtx>(mod${index}),`);
    }
  }
  lines.push("};");
  return lines;
}

export function moduleInitLines(): string[] {
  return [
    "export const pageDeclarations: Record<string, PageDeclarationSummary> = {};",
    "let hasLoad = false;",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  assertRouteModuleDeclarations(pattern, mod);",
    "  if (mod.load !== undefined) {",
    "    hasLoad = true;",
    "  }",
    '  pageDeclarations[pattern] = { render: mod.render ?? "static", ...(mod.navigation === undefined ? {} : { navigation: mod.navigation }), ...(mod.prefetch === undefined ? {} : { prefetch: mod.prefetch }), ...(mod.sitemap === undefined ? {} : { sitemap: mod.sitemap }) };',
    "  if (mod.cache !== undefined) {",
    String.raw`    pageCacheDecls.set(pattern, { declaration: normalizePageCache(pattern, mod.cache), keyPrefix: pageCacheGeneration + "\n" + pattern + "\n" });`,
    "  }",
    "}",
  ];
}

export function layoutLines(layouts: readonly { pattern: string }[]): string[] {
  if (layouts.length === 0) {
    return [
      "const layoutComponents: Record<string, ComponentType<never>> = {};",
      "export const layoutDeclarations: Record<string, boolean> = {};",
      "const layoutDeclarationValues: Record<string, { loading?: ComponentType<never> }> = {};",
      "const layoutPatterns: string[] = [];",
    ];
  }
  const lines = ["const layoutComponents: Record<string, ComponentType<never>> = {"];
  for (const [index, layout] of layouts.entries()) {
    lines.push(`  ${JSON.stringify(layout.pattern)}: Layout${index}.default,`);
  }
  lines.push("};", "export const layoutDeclarations: Record<string, boolean> = {");
  for (const [index, layout] of layouts.entries()) {
    lines.push(
      `  ${JSON.stringify(layout.pattern)}: Reflect.get(Layout${index}, "layout") as unknown as boolean,`,
    );
  }
  lines.push(
    "};",
    "const layoutDeclarationValues: Record<string, { loading?: ComponentType<never> }> = {",
  );
  for (const [index, layout] of layouts.entries()) {
    lines.push(
      `  ${JSON.stringify(layout.pattern)}: (Reflect.get(Layout${index}, "layout") ?? {}) as { loading?: ComponentType<never> },`,
    );
  }
  lines.push(
    "};",
    `const layoutPatterns: string[] = [${layouts.map((layout) => JSON.stringify(layout.pattern)).join(", ")}];`,
    "for (const [pattern, declaration] of Object.entries(layoutDeclarations)) {",
    "  layoutDeclarations[pattern] = assertLayoutDeclaration(pattern, declaration);",
    "}",
    "for (const [pattern, component] of Object.entries(layoutComponents)) {",
    '  if (typeof component !== "function") {',
    "    throw new TypeError(`layout ${pattern} must default-export a component function`);",
    "  }",
    "}",
  );
  return lines;
}

export function appShellLines(appFile: string | null): string[] {
  if (appFile === null) {
    return [];
  }
  return [
    'if (typeof AppShell !== "function") {',
    `  throw new TypeError(${JSON.stringify(`app shell ${appFile} must default-export a component function`)});`,
    "}",
  ];
}

export function islandValidationLines(islandFiles: readonly string[]): string[] {
  if (islandFiles.length === 0) {
    return [];
  }
  const lines = ["const islandModules: [string, unknown][] = ["];
  for (const [index, file] of islandFiles.entries()) {
    lines.push(`  [${JSON.stringify(file)}, isl${index}],`);
  }
  lines.push(
    "];",
    "for (const [file, island] of islandModules) {",
    "  const definition = (island as { definition?: unknown } | null)?.definition;",
    '  if (typeof definition !== "object" || definition === null || typeof (definition as { component?: unknown }).component !== "function") {',
    '    throw new TypeError(`island file "${file}" must default-export the result of defineIsland(...)`);',
    "  }",
    "}",
  );
  return lines;
}

export function pluginServerLines(plugins: readonly PluginServerDescriptor[]): string[] {
  if (plugins.length === 0) {
    return [];
  }
  const lines: string[] = [];
  for (const [index, plugin] of plugins.entries()) {
    lines.push(
      plugin.exportName === "default"
        ? `import plugin${index} from ${JSON.stringify(plugin.specifier)};`
        : `import { ${plugin.exportName} as plugin${index} } from ${JSON.stringify(plugin.specifier)};`,
    );
  }
  lines.push("const pluginServerContributions = [");
  for (const [index, plugin] of plugins.entries()) {
    lines.push(
      `  resolveServerPlugin(${JSON.stringify(plugin.name)}, plugin${index}, ${plugin.optionsJson ?? "undefined"}),`,
    );
  }
  lines.push("];");
  return lines;
}

export function middlewareLines(hasMiddleware: boolean, hasPlugins = false): string[] {
  if (!hasPlugins) {
    if (hasMiddleware) {
      return [
        'if (typeof middlewareFn !== "function") {',
        '  throw new TypeError("middleware file must default-export the result of defineMiddleware(...)");',
        "}",
        "export const middleware: Middleware | null = middlewareFn;",
      ];
    }
    return ["export const middleware: Middleware | null = null;"];
  }
  const lines = hasMiddleware
    ? [
        'if (typeof middlewareFn !== "function") {',
        '  throw new TypeError("middleware file must default-export the result of defineMiddleware(...)");',
        "}",
        "const appMiddleware: Middleware | null = middlewareFn;",
      ]
    : ["const appMiddleware: Middleware | null = null;"];
  return lines;
}

export function hooksSource(hasServerFile: boolean, hasPlugins = false): string[] {
  if (!hasPlugins) {
    return hasServerFile
      ? [
          "export const hooks: DispatchHooks<AppCtx> | null = (serverDeclaration.hooks ?? null) as DispatchHooks<AppCtx> | null;",
        ]
      : ["export const hooks: DispatchHooks<AppCtx> | null = null;"];
  }
  return hasServerFile
    ? [
        "export const hooks: DispatchHooks<AppCtx> | null = composePluginHooks(pluginServerContributions.map((contribution) => contribution.hooks), (serverDeclaration.hooks ?? null) as DispatchHooks<AppCtx> | null) as DispatchHooks<AppCtx> | null;",
      ]
    : [
        "export const hooks: DispatchHooks<AppCtx> | null = composePluginHooks(pluginServerContributions.map((contribution) => contribution.hooks), null);",
      ];
}

export function discoveryEntrySource(
  endpointsFiles: readonly string[],
  endpointsAbsDir: string,
): string {
  if (endpointsFiles.length === 0) {
    return "export const endpointList = [\n];\n";
  }
  const lines = [
    'import { endpointDeclaration } from "@kamski-js/backend";',
    'import { declaredCsrfCookieName } from "@kamski-js/backend/internal";',
  ];
  for (const [index, file] of endpointsFiles.entries()) {
    lines.push(
      `import endpoint${index} from ${JSON.stringify(toPosix(join(endpointsAbsDir, file)))};`,
    );
  }
  lines.push("export const endpointList = [");
  for (const [index, file] of endpointsFiles.entries()) {
    lines.push(
      `  { csrfCookieName: declaredCsrfCookieName(endpoint${index}), declaration: endpointDeclaration(endpoint${index}), file: ${JSON.stringify(file)} },`,
    );
  }
  lines.push("];", "");
  return lines.join("\n");
}

export function backendSource(args: {
  endpointsFiles: readonly string[];
  maxBodyBytes?: number | undefined;
  openapi: { title: string; version: string } | null;
  pages: readonly { pattern: string }[];
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [
      "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean; transport: string[] }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request, _execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response | null> {",
      "  return null;",
      "}",
      "export async function executeSocket(): Promise<null> {",
      "  return null;",
      "}",
    ];
  }
  const patterns = args.pages.map((page) => page.pattern);
  const lines = [
    "const discoveredEndpoints: DiscoveredEndpoint[] = [",
    ...args.endpointsFiles.map(
      (file, index) => `  { endpoint: endpoint${index}, file: ${JSON.stringify(file)} },`,
    ),
    "];",
    "const backendRoutes = createRouteEntries(discoveredEndpoints);",
    `assertNoEndpointConflicts(${JSON.stringify(patterns)}, backendRoutes);`,
    `assertDeclaredInvalidation({ endpoints: discoveredEndpoints.map((found) => found.endpoint), hasPages: ${args.pages.length > 0}, knownTemplates: [...pageCacheDecls.values()].flatMap((entry) => entry.declaration.tags) });`,
    "export const endpointList: { file: string; method: string; path: string; rateLimitRejectsMissingIp: boolean; transport: string[] }[] = discoveredEndpoints.map((found) => ({",
    "  file: found.file,",
    "  method: found.endpoint.method,",
    "  path: found.endpoint.path,",
    "  rateLimitRejectsMissingIp: (found.endpoint.rateLimits ?? []).some(",
    '    (rateLimit) => rateLimit.key === "ip" && rateLimit.onMissingIp === "reject",',
    "  ),",
    '  transport: [...(found.endpoint.transport ?? ["fetch"])],',
    "})).toSorted((a, b) => a.method.localeCompare(b.method) || a.path.localeCompare(b.path));",
    args.openapi === null
      ? "export const openApiDocument: Record<string, unknown> | null = null;"
      : `export const openApiDocument: Record<string, unknown> | null = generateOpenApi(backendRoutes, ${JSON.stringify(args.openapi)});`,
    "export async function executeBackend(request: Request, execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response | null> {",
    "  ensurePageCacheStore();",
    "  return dispatchRequest(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    execution,",
    "    ...(hooks === null ? {} : { hooks }),",
    "    invalidateCache: invalidateDeclaredPageCache,",
    ...(args.maxBodyBytes === undefined ? [] : [`    maxBodyBytes: ${args.maxBodyBytes},`]),
    "  });",
    "}",
    "export async function executeSocket(request: Request, transport: SocketTransport, execution?: { waitUntil(promise: Promise<unknown>): void }): Promise<SocketDispatchResult | null> {",
    "  ensurePageCacheStore();",
    "  return dispatchSocket(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    execution,",
    "    ...(hooks === null ? {} : { hooks }),",
    "    transport,",
    "  });",
    "}",
  ];
  return lines;
}
