import { join } from "node:path";
import {
  backendSource,
  cspNonceSource,
  feedsSource,
  hooksSource,
  pageCacheSource,
} from "./build-helpers.ts";
import { runtimeFunctionsSource } from "./entry-sources.ts";
import { islandNameFromFile } from "../render/island.ts";

interface ServerEntrySourceArgs {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  errorFile: string | null;
  pages: { pattern: string; file: string; markdown?: boolean }[];
  layouts: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkInternal: string;
  middlewareFile?: string | null;
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: { title: string; version: string } | null;
  serverFile: string | null;
  feedsFiles?: string[];
  feedsAbsDir?: string;
  imagesManifestFile?: string;
}

export function serverEntrySource(args: ServerEntrySourceArgs): string {
  assertBackendReady(args);
  const feedsFiles = args.feedsFiles ?? [],
    feedsAbsDir = args.feedsAbsDir ?? join(args.root, "feeds"),
    imagesManifestFile = args.imagesManifestFile ?? join(args.root, ".kamski", "images.ts"),
    normalized: NormalizedServerEntrySourceArgs = {
      ...args,
      feedsAbsDir,
      feedsFiles,
      imagesManifestFile,
    };
  const lines: string[] = [
    "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。",
    'import { h, type ComponentType, type VNode } from "preact";',
    "import {",
    ...(feedsFiles.length > 0 ? ["  assertFeedDefinition,", "  renderFeed,"] : []),
    "  assertNoEndpointConflicts,",
    "  assertRouteModuleDeclarations,",
    "  cacheKeyFor,",
    "  composePage,",
    "  expandStaticPaths,",
    "  layoutPatternsFor,",
    "  markdownRoute,",
    "  normalizePageCache,",
    "  renderPageResolved,",
    "  renderPageStream,",
    "  routeModule,",
    "  requestMayUseCache,",
    "  resolveLoadOutcome,",
    "  type ExpandedPath,",
    "  type IslandInfo,",
    "  type KamskiConfig,",
    "  type LayoutProps,",
    "  type LoadOutcome,",
    "  type Middleware,",
    "  type PageMeta,",
    "  type RenderedPage,",
    "  type RenderMode,",
    "  type RouteModule,",
    "  type RuntimeHooks,",
    "  type RuntimeStreamResult,",
    `} from ${JSON.stringify(args.frameworkInternal)};`,
  ];
  const { lines: importedLines, middlewareFile } = appImportLines(normalized);
  lines.push(...importedLines);
  const modules: { key: string; file: string; markdown?: boolean }[] = args.pages.map((page) =>
    page.markdown === true
      ? { key: page.pattern, file: page.file, markdown: true }
      : { key: page.pattern, file: page.file },
  );
  if (args.notfoundFile !== null) {
    modules.push({ key: "/404", file: args.notfoundFile });
  }
  if (args.errorFile !== null) {
    modules.push({ key: "/500", file: args.errorFile });
  }
  for (const [i, mod] of modules.entries()) {
    if (mod.markdown === true) {
      lines.push(
        `import mdSrc${i} from ${JSON.stringify(`${join(args.root, args.routesDir, mod.file)}?raw`)};`,
      );
    } else {
      lines.push(
        `import * as mod${i} from ${JSON.stringify(join(args.root, args.routesDir, mod.file))};`,
      );
    }
  }
  for (const [i, file] of args.islandFiles.entries()) {
    lines.push(`import isl${i} from ${JSON.stringify(join(args.islandsAbsDir, file))};`);
  }
  for (const [i, file] of args.islandFiles.entries()) {
    lines.push(
      `if ((typeof isl${i} !== "object" && typeof isl${i} !== "function") || isl${i} === null || typeof isl${i}.definition !== "object" || isl${i}.definition === null || typeof isl${i}.definition.component !== "function") {`,
      `  throw new Error(\`island file "${file}" must default-export the result of defineIsland(...)\`);`,
      "}",
    );
  }
  lines.push(
    "const islandInfo = new Map<object, IslandInfo>([",
    ...args.islandFiles.map((file, i) => {
      const name = islandNameFromFile(file);
      return `  [isl${i}.definition, { name: ${JSON.stringify(name)}, src: ${JSON.stringify(`/assets/islands/${name}.js`)} }],`;
    }),
    "]);",
    "// 集約は routeModule を通す。load と getStaticPaths はアプリの Ctx で型検査され、残りの宣言は読み込み時に検証される。",
    "const modules: Record<string, RouteModule> = {",
  );
  for (const [i, mod] of modules.entries()) {
    lines.push(
      mod.markdown === true
        ? `  ${JSON.stringify(mod.key)}: markdownRoute(mdSrc${i}, ${JSON.stringify(mod.file)}),`
        : `  ${JSON.stringify(mod.key)}: routeModule<AppCtx>(mod${i}),`,
    );
  }
  lines.push(
    "};",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  assertRouteModuleDeclarations(pattern, mod);",
    "}",
    "export const pageModes: Record<string, RenderMode> = {};",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    '  if (pattern !== "/404" && pattern !== "/500") {',
    '    pageModes[pattern] = mod.mode ?? "ssg";',
    "  }",
    "}",
    "const layoutComponents: Record<string, ComponentType<LayoutProps>> = {",
    ...args.layouts.map((layout, i) => `  ${JSON.stringify(layout.pattern)}: Layout${i},`),
    "};",
    "for (const [pattern, component] of Object.entries(layoutComponents)) {",
    '  if (typeof component !== "function") {',
    "    throw new Error(`layout ${pattern} must default-export a component function`);",
    "  }",
    "}",
    `const layoutPatterns: string[] = ${JSON.stringify(args.layouts.map((l) => l.pattern))};`,
    ...(middlewareFile === null
      ? ["export const middleware: Middleware | null = null;"]
      : [
          'if (typeof middlewareFn !== "function") {',
          '  throw new Error("middleware file must default-export a function");',
          "}",
          "export const middleware: Middleware | null = middlewareFn;",
        ]),
    ...(args.appFile === null
      ? []
      : [
          'if (typeof AppShell !== "function") {',
          `  throw new Error(\`app file "${args.appFile}" must default-export a component function\`);`,
          "}",
        ]),
    ...ctxSource(args.serverFile !== null),
    ...hooksSource(args.serverFile !== null),
    ...cspNonceSource(args.serverFile !== null),
    ...backendSource(args),
    ...feedsSource(feedsFiles),
    ...pageCacheSource(join(args.root, ".kamski", "page-cache.ts")),
    "export const features = {",
    "  endpointCount: endpointList.length,",
    "  hasLoad: Object.values(modules).some((mod) => mod.load !== undefined),",
    "};",
    ...renderFunctionsSource(args.appFile !== null),
    ...runtimeFunctionsSource(),
  );
  return lines.join("\n");
}

type NormalizedServerEntrySourceArgs = ServerEntrySourceArgs &
  Required<Pick<ServerEntrySourceArgs, "feedsAbsDir" | "feedsFiles" | "imagesManifestFile">>;

function appImportLines(args: NormalizedServerEntrySourceArgs): {
  lines: string[];
  middlewareFile: string | null;
} {
  const lines: string[] = [];
  if (args.appFile !== null) {
    lines.push(
      `import AppShell from ${JSON.stringify(join(args.root, args.routesDir, args.appFile))};`,
    );
  }
  const middlewareFile = args.middlewareFile ?? null;
  if (middlewareFile !== null) {
    lines.push(
      `import middlewareFn from ${JSON.stringify(join(args.root, args.routesDir, middlewareFile))};`,
    );
  }
  if (args.serverFile !== null) {
    lines.push(`import * as appServer from ${JSON.stringify(args.serverFile)};`);
  }
  lines.push(
    ...backendImportLines(args),
    `import { imageManifest } from ${JSON.stringify(args.imagesManifestFile)};`,
  );
  for (const [i, file] of args.feedsFiles.entries()) {
    lines.push(`import feed${i} from ${JSON.stringify(join(args.feedsAbsDir, file))};`);
  }
  for (const [i, layout] of args.layouts.entries()) {
    lines.push(
      `import Layout${i} from ${JSON.stringify(join(args.root, args.routesDir, layout.file))};`,
    );
  }
  return { lines, middlewareFile };
}

function ctxSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return [
      "export type AppCtx = Record<string, unknown>;",
      "const sharedCtx: AppCtx = Object.freeze({});",
      "export function bindEnv(_env: unknown): void {",
      "  // サーバ設定ファイルがないアプリでは、env の受け手がいない。",
      "}",
      "async function ensureCtx(): Promise<AppCtx> {",
      "  return sharedCtx;",
      "}",
      "export async function getCtx(): Promise<AppCtx> {",
      "  return ensureCtx();",
      "}",
    ];
  }
  return [
    "export type AppCtx = Awaited<ReturnType<typeof appServer.createCtx>>;",
    'const createCtxFactory: unknown = Reflect.get(appServer, "createCtx");',
    'if (typeof createCtxFactory !== "function") {',
    '  throw new Error("kamski server file must export createCtx");',
    "}",
    "let workerEnv: unknown;",
    "let envBound = false;",
    "export function bindEnv(env: unknown): void {",
    "  if (!envBound) {",
    "    envBound = true;",
    "    workerEnv = env;",
    "  }",
    "}",
    "let ctxPromise: Promise<AppCtx> | null = null;",
    "function ensureCtx(): Promise<AppCtx> {",
    "  if (ctxPromise === null) {",
    "    ctxPromise = Promise.resolve()",
    "      .then(() => (createCtxFactory as (env: unknown) => unknown)(workerEnv))",
    "      .then((created) => Object.freeze(created) as AppCtx);",
    "  }",
    "  return ctxPromise;",
    "}",
    "export async function getCtx(): Promise<AppCtx> {",
    "  return ensureCtx();",
    "}",
  ];
}

function assertBackendReady(args: {
  endpointsFiles: string[];
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: { title: string; version: string } | null;
}): void {
  if (
    args.endpointsFiles.length > 0 &&
    (args.backendRouteTable === null || args.backendDispatch === null)
  ) {
    throw new Error("backend modules are required when endpoints exist");
  }
  if (args.openapi !== null && args.endpointsFiles.length > 0 && args.backendIndex === null) {
    throw new Error("backend index module is required when openapi is enabled with endpoints");
  }
}

function backendImportLines(args: {
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: { title: string; version: string } | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const lines = [
    `import { createRouteEntries, type DiscoveredEndpoint } from ${JSON.stringify(args.backendRouteTable)};`,
    `import { dispatchRequest } from ${JSON.stringify(args.backendDispatch)};`,
  ];
  if (args.openapi !== null) {
    lines.push(`import { generateOpenApi } from ${JSON.stringify(args.backendIndex)};`);
  }
  for (const [i, file] of args.endpointsFiles.entries()) {
    lines.push(`import endpoint${i} from ${JSON.stringify(join(args.endpointsAbsDir, file))};`);
  }
  return lines;
}

function renderFunctionsSource(hasAppShell: boolean): string[] {
  return [
    "function composeTree(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  props: Record<string, unknown>,",
    "  config: KamskiConfig,",
    "  request?: Request,",
    "): { title: string; meta: PageMeta | undefined; node: VNode<any> } {",
    "  const layoutChain = layoutPatternsFor(layoutPatterns, pattern).toReversed();",
    "  const composed = composePage(mod.default, { ...props, params, ...(request === undefined ? {} : { request }) }, layoutChain.length > 0);",
    "  // ページと layout で props の型が異なるため、合成中の型は VNode<any> に緩める。",
    "  let content: VNode<any> = composed.content;",
    "  for (const layoutPattern of layoutChain) {",
    "    content = h(layoutComponents[layoutPattern]!, { params, slots: composed.slots, data: mod.data }, content);",
    "  }",
    hasAppShell ? "  const wrapped = h(AppShell, null, content);" : "  const wrapped = content;",
    "  return { meta: mod.meta, node: wrapped, title: mod.title ?? config.title };",
    "}",
    "async function renderOne(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  props: Record<string, unknown>,",
    "  config: KamskiConfig,",
    "  request?: Request,",
    "): Promise<{ title: string; meta: PageMeta | undefined; page: RenderedPage }> {",
    "  const composed = composeTree(pattern, mod, params, props, config, request);",
    "  return { meta: composed.meta, page: await renderPageResolved(composed.node, { imageManifest, islandInfo }), title: composed.title };",
    "}",
    "async function runLoad(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  request: Request,",
    "): Promise<LoadOutcome> {",
    "  if (mod.load === undefined) {",
    '    return { kind: "props", props: {} };',
    "  }",
    "  const value: unknown = await mod.load({ ctx: await ensureCtx(), params, request });",
    "  return resolveLoadOutcome(pattern, value);",
    "}",
    "async function outcomeToResult(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  outcome: LoadOutcome,",
    "  config: KamskiConfig,",
    "  request?: Request,",
    "): Promise<",
    "  | { title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "  | { redirect: { url: string; status: number } }",
    "  | { notfound: true }",
    "> {",
    '  if (outcome.kind === "redirect") {',
    "    return { redirect: { status: outcome.status, url: outcome.url } };",
    "  }",
    '  if (outcome.kind === "notfound") {',
    "    return { notfound: true };",
    "  }",
    "  return renderOne(pattern, mod, params, outcome.props, config, request);",
    "}",
    "function outcomeToStream(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  outcome: LoadOutcome,",
    "  config: KamskiConfig,",
    "  request: Request,",
    "):",
    "  | { stream: RuntimeStreamResult }",
    "  | { redirect: { url: string; status: number } }",
    "  | { notfound: true } {",
    '  if (outcome.kind === "redirect") {',
    "    return { redirect: { status: outcome.status, url: outcome.url } };",
    "  }",
    '  if (outcome.kind === "notfound") {',
    "    return { notfound: true };",
    "  }",
    "  const composed = composeTree(pattern, mod, params, outcome.props, config, request);",
    "  const scriptNonce = cspNonce === null ? undefined : cspNonce(request);",
    "  return { stream: { body: renderPageStream(composed.node, { imageManifest, islandInfo, ...(scriptNonce === undefined ? {} : { scriptNonce }) }), meta: composed.meta, title: composed.title } };",
    "}",
    "",
  ];
}

export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntryTypesSource,
  workerEntrySource,
  wranglerConfigSource,
} from "./entry-sources.ts";
