/**
 * ビルドが生成するエントリ（サーバ／loader／island ごと）のソース。
 * 生成コードに @ts-nocheck は付けず、型検査は利用者プロジェクト側で
 * 行う。型の例外は、集約点で unknown を経由する変換だけである。
 */
import { join } from "node:path";
import { backendSource, feedsSource, hooksSource, pageCacheSource } from "./build-helpers.ts";
import { runtimeFunctionsSource } from "./entry-sources.ts";
import { islandNameFromFile } from "../render/island.ts";

interface ServerEntrySourceArgs {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  /** _500 ページのファイル。無ければ null。 */
  errorFile: string | null;
  pages: { pattern: string; file: string; markdown?: boolean }[];
  layouts: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkInternal: string;
  middlewareFile?: string | null;
  /** Endpoints/ 配下の宣言ファイル（相対パス）。空ならバックエンドなし。 */
  endpointsFiles: string[];
  endpointsAbsDir: string;
  /** バックエンドの route-table モジュール（createRouteEntries）の絶対パス。 */
  backendRouteTable: string | null;
  /** バックエンドの dispatch モジュール（dispatchRequest）の絶対パス。 */
  backendDispatch: string | null;
  /** バックエンドの index モジュール（generateOpenApi）の絶対パス。 */
  backendIndex: string | null;
  /** OpenAPI 生成の設定。有効な場合だけ backendIndex から生成関数を読む。 */
  openapi: { title: string; version: string } | null;
  /** サーバ設定ファイル（kamski.server.ts）の絶対パス。無ければ null。 */
  serverFile: string | null;
  /** Feeds/ 配下の宣言ファイル（相対パス）。空ならフィードなし。 */
  feedsFiles?: string[];
  /** Feeds/ の絶対パス。省略時は root/feeds。 */
  feedsAbsDir?: string;
  /**
   * 生成済み画像マニフェスト（.kamski/images.ts）の絶対パス。
   * 省略時は root/.kamski/images.ts（build／dev の置き場）。
   */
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
    "  cacheKeyFor,",
    "  composePage,",
    "  expandStaticPaths,",
    "  layoutPatternsFor,",
    "  markdownRoute,",
    "  normalizePageCache,",
    "  PageCache,",
    "  renderPageResolved,",
    "  renderPageStream,",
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
  lines.push(
    "const islandInfo = new Map<object, IslandInfo>([",
    ...args.islandFiles.map((file, i) => {
      const name = islandNameFromFile(file);
      return `  [isl${i}.definition, { name: ${JSON.stringify(name)}, src: ${JSON.stringify(`/assets/islands/${name}.js`)} }],`;
    }),
    "]);",
    "// ページごとに props の型が異なるため、契約型への変換はこの集約点だけ unknown を経由する。",
    "const modules: Record<string, RouteModule> = {",
  );
  for (const [i, mod] of modules.entries()) {
    lines.push(
      mod.markdown === true
        ? `  ${JSON.stringify(mod.key)}: markdownRoute(mdSrc${i}, ${JSON.stringify(mod.file)}),`
        : `  ${JSON.stringify(mod.key)}: mod${i} as unknown as RouteModule,`,
    );
  }
  lines.push(
    "};",
    "const layoutComponents: Record<string, ComponentType<LayoutProps>> = {",
    ...args.layouts.map(
      (layout, i) =>
        `  ${JSON.stringify(layout.pattern)}: Layout${i} as unknown as ComponentType<LayoutProps>,`,
    ),
    "};",
    `const layoutPatterns: string[] = ${JSON.stringify(args.layouts.map((l) => l.pattern))};`,
    middlewareFile === null
      ? "export const middleware: Middleware | null = null;"
      : "export const middleware: Middleware | null = middlewareFn as unknown as Middleware;",
    ...ctxSource(args.serverFile !== null),
    ...hooksSource(args.serverFile !== null),
    ...backendSource(args),
    ...feedsSource(feedsFiles),
    ...pageCacheSource(),
    "export const features = {",
    "  endpointCount: endpointList.length,",
    "  hasLoad: Object.values(modules).some((mod) => mod.load !== undefined),",
    "};",
    ...renderFunctionsSource(args.appFile !== null),
    ...runtimeFunctionsSource(),
  );
  return lines.join("\n");
}

/** フィードと画像マニフェストの置き場を解決済みにした生成引数。 */
type NormalizedServerEntrySourceArgs = ServerEntrySourceArgs &
  Required<Pick<ServerEntrySourceArgs, "feedsAbsDir" | "feedsFiles" | "imagesManifestFile">>;

/** アプリ側モジュール（AppShell、middleware、サーバ設定、フィード等）の import 行。 */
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

/**
 * Ctx の用意。サーバ設定ファイルがある場合は、その createCtx を
 * 起動後に一度だけ呼ぶ（結果はエンドポイントと全ページの load で
 * 共有する）。無い場合は空のオブジェクトを共有する。
 * Workers では、アダプタが最初の要求の前に bindEnv で env
 * （bindings）を渡し、createCtx の引数として届く。Node では
 * bindEnv は呼ばれず、引数は undefined である。env が届くのは
 * サーバ設定ファイル（createCtx）だけであり、ページ・load・
 * island・middleware へは渡らない。ctx の実体はモジュールに
 * 保持されるため、Workers では isolate の寿命の間だけ生きる。
 */
function ctxSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return [
      "const sharedCtx: Record<string, unknown> = {};",
      "export function bindEnv(_env: unknown): void {",
      "  // サーバ設定ファイルがないアプリでは、env の受け手がいない。",
      "}",
      "async function ensureCtx(): Promise<unknown> {",
      "  return sharedCtx;",
      "}",
    ];
  }
  return [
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
    "let ctxPromise: Promise<unknown> | null = null;",
    "function ensureCtx(): Promise<unknown> {",
    "  if (ctxPromise === null) {",
    "    ctxPromise = Promise.resolve().then(() => (createCtxFactory as (env: unknown) => unknown)(workerEnv));",
    "  }",
    "  return ctxPromise;",
    "}",
  ];
}

/** 生成に必要なバックエンド側モジュールが揃っているかを先に落とす。 */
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

/** エンドポイント宣言とバックエンド関数の import 行。宣言が無ければ空。 */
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
    "  return { stream: { body: renderPageStream(composed.node, { imageManifest, islandInfo }), meta: composed.meta, title: composed.title } };",
    "}",
    "",
  ];
}

export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  workerEntrySource,
  wranglerConfigSource,
} from "./entry-sources.ts";
