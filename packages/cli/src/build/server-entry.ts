import {
  appShellLines,
  backendSource,
  hooksSource,
  islandValidationLines,
  layoutLines,
  middlewareLines,
  moduleInitLines,
  modulesRecordLines,
  type PluginServerDescriptor,
} from "./generated-sources.ts";
import { pageCacheDeclLines, pageCacheSource } from "./page-cache-source.ts";
import { runtimeFunctionsSource } from "./runtime-source.ts";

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

function islandName(file: string): string {
  const base = file.split("/").at(-1) as string;
  return base.replace(/\.(?:tsx|ts|jsx|js)$/u, "");
}

import {
  ensureCtxLines,
  serverEntryContext,
  serverEntryImportLines,
  testInstanceLines,
} from "./server-entry-parts.ts";
export function serverEntrySource(args: ServerEntryArgs): string {
  const context = serverEntryContext(args);
  const { feedsFiles, hasPlugins, hasServer, modules, siteParts } = context;
  const lines = serverEntryImportLines(args, context);
  if (hasServer) {
    lines.push(
      'if (Reflect.get(appServer, "cspNonce") !== undefined) {',
      '  throw new Error("kamski server file cspNonce is no longer used; the framework generates the CSP nonce and the policy is declared with csp in kamski.config.ts");',
      "}",
      "const serverDeclaration = assertServerDeclaration(appServer.default);",
      "type AppCtx = CtxOfDeclaration<typeof serverDeclaration>;",
    );
  } else {
    lines.push("type AppCtx = { site: string | undefined };");
  }
  lines.push(
    `const pageMessages: PageMessages | undefined = ${args.pageMessages === undefined ? "undefined" : JSON.stringify(args.pageMessages)};`,
    `const siteDeclaration = {${siteParts.length === 0 ? "" : ` ${siteParts.join(", ")} `}};`,
    'interface PlatformSourceState { bindings?: unknown; env: unknown; production: boolean; runtime: "build" | "dev" | "node" | "test" | "workers" }',
    "let platformSource: PlatformSourceState | null = null;",
    "let sharedPlatform: ReturnType<typeof resolveServerPlatform> | undefined = undefined;",
    "let sharedCtx: AppCtx | undefined = undefined;",
    "let ctxPromise: Promise<AppCtx> | null = null;",
    "let jobQueueRuntime: { drain: (() => Promise<void>) | null } | null = null;",
    "function defaultPlatformSource(): PlatformSourceState {",
    "  const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;",
    `  return { env: processEnv ?? {}, production: false, runtime: ${args.dev === true ? '"dev"' : '"build"'} };`,
    "}",
    'export function bindEnv(env: unknown, options?: { bindings?: unknown; production?: boolean; runtime?: "build" | "dev" | "node" | "test" | "workers" }): void {',
    "  platformSource = {",
    "    ...(options?.bindings === undefined ? {} : { bindings: options.bindings }),",
    "    env,",
    "    production: options?.production ?? true,",
    '    runtime: options?.runtime ?? "workers",',
    "  };",
    "}",
    ...ensureCtxLines(hasServer, args.dev === true),
    "export async function getCtx(): Promise<AppCtx> {",
    "  return ensureCtx();",
    "}",
    "export async function drainJobs(): Promise<void> {",
    "  await jobQueueRuntime?.drain?.();",
    "}",
    ...pageCacheDeclLines(args.generation ?? "build"),
    ...pageCacheSource({ dev: args.dev, hasServerFile: hasServer }),
    ...islandValidationLines(args.islandFiles),
    "const islandInfo = new Map<object, { name: string; src: string }>([",
    ...args.islandFiles.map(
      (file, index) =>
        `  [isl${index}.definition, { name: ${JSON.stringify(islandName(file))}, src: ${JSON.stringify(`/assets/islands/${islandName(file)}.js`)} }],`,
    ),
    "]);",
    "export const islandTriggers: Record<string, string> = {",
    ...args.islandFiles.map(
      (file, index) =>
        `  ${JSON.stringify(islandName(file))}: triggerToString(isl${index}.definition.trigger),`,
    ),
    "};",
    ...appShellLines(args.appFile),
    args.appFile === null
      ? "function wrapAppShell(content: VNode, _pathname: string): VNode { return content; }"
      : "function wrapAppShell(content: VNode, pathname: string): VNode { return h(AppShell as never, { pathname } as never, content) as VNode; }",
    ...layoutLines(args.layouts),
    ...modulesRecordLines(modules, args.markdownFile !== null && args.markdownFile !== undefined),
    ...moduleInitLines(),
    ...middlewareLines(
      args.middlewareFile !== null && args.middlewareFile !== undefined,
      hasPlugins,
    ),
    ...(hasPlugins
      ? [
          "export const middleware: Middleware | null = composePluginMiddleware(pluginServerContributions.map((contribution) => contribution.middleware), appMiddleware);",
        ]
      : []),
    ...hooksSource(hasServer, hasPlugins),
  );
  if (hasServer) {
    lines.push(
      "export const health: HealthDeclaration<AppCtx> | null = (serverDeclaration.health ?? null) as HealthDeclaration<AppCtx> | null;",
      "export const lifecycle: Lifecycle | null = (serverDeclaration.lifecycle ?? health?.lifecycle ?? null) as Lifecycle | null;",
      "export const jobs: unknown = (serverDeclaration as { jobs?: unknown }).jobs ?? null;",
    );
  } else {
    lines.push(
      "export const health: HealthDeclaration<AppCtx> | null = null;",
      "export const lifecycle: Lifecycle | null = null;",
      "export const jobs: unknown = null;",
    );
  }
  if (hasServer) {
    lines.push("export const declaredPlatform = platformSummary(serverDeclaration as never);");
  } else {
    lines.push("export const declaredPlatform = { bindings: [], clientEnvKeys: [], envKeys: [] };");
  }
  lines.push(
    ...testInstanceLines(hasServer),
    ...backendSource({
      endpointsFiles: args.endpointsFiles,
      ...(args.maxBodyBytes === undefined ? {} : { maxBodyBytes: args.maxBodyBytes }),
      openapi: args.openapi,
      pages: args.pages,
    }),
    "export const features: { endpointCount: number; hasLoad: boolean } = {",
    "  endpointCount: endpointList.length,",
    "  hasLoad,",
    "};",
    'const defaultConfig: KamskiConfig = { contentFile: "kamski.content.ts", endpointsDir: "endpoints", feedsDir: "feeds", imagesDir: "images", islandsDir: "islands", lang: "en", markdownFile: "kamski.markdown.ts", outDir: "dist", publicDir: "public", routesDir: "routes", serverDir: "server", serverFile: "kamski.server.ts", title: "kamski app" };',
  );
  if (feedsFiles.length === 0) {
    lines.push(
      "export async function renderFeeds(_config: KamskiConfig): Promise<FeedOutput[]> {",
      "  return [];",
      "}",
    );
  } else {
    lines.push(
      "const feedDefinitions = [",
      ...feedsFiles.map(
        (file, index) => `  assertFeedDefinition(feed${index}, ${JSON.stringify(file)}),`,
      ),
      "];",
      "export async function renderFeeds(config: KamskiConfig): Promise<FeedOutput[]> {",
      "  const ctx = await ensureCtx();",
      "  const locales = config.i18n?.locales ?? [config.lang];",
      "  const outputs: FeedOutput[] = [];",
      "  for (const definition of feedDefinitions) {",
      "    for (const locale of locales) {",
      "      outputs.push(await renderFeed(definition, { ctx, locale }, config.i18n));",
      "    }",
      "  }",
      "  return outputs;",
      "}",
    );
  }
  lines.push(runtimeFunctionsSource({ dev: args.dev, hasAppShell: args.appFile !== null }), "");
  return lines.join("\n");
}
