/**
 * ビルドが生成するエントリ（サーバ／loader／island ごと）のソース。
 * 生成コードに @ts-nocheck は付けず、型検査は利用者プロジェクト側で
 * 行う。型の例外は、集約点で unknown を経由する変換だけである。
 */
import { join } from "node:path";
import type { KamskiConfig } from "./config.ts";
import { islandNameFromFile } from "./island.ts";

export function serverEntrySource(args: {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  pages: { pattern: string; file: string; markdown?: boolean }[];
  layouts: { pattern: string; file: string }[];
  apiRoutes: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkIndex: string;
  middlewareFile?: string | null;
}): string {
  const lines: string[] = [
    "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。",
    'import { h, type ComponentType, type VNode } from "preact";',
    "import {",
    "  composePage,",
    "  executeApiRoute,",
    "  executeApiRouteAt,",
    "  executeRuntimeApi,",
    "  expandStaticPaths,",
    "  layoutPatternsFor,",
    "  markdownRoute,",
    "  renderPage,",
    "  type ApiExecution,",
    "  type ApiModule,",
    "  type ExpandedPath,",
    "  type IslandInfo,",
    "  type KamskiConfig,",
    "  type LayoutProps,",
    "  type Middleware,",
    "  type PageMeta,",
    "  type RenderedPage,",
    "  type RouteModule,",
    `} from ${JSON.stringify(args.frameworkIndex)};`,
  ];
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
  for (const [i, layout] of args.layouts.entries()) {
    lines.push(
      `import Layout${i} from ${JSON.stringify(join(args.root, args.routesDir, layout.file))};`,
    );
  }
  for (const [i, route] of args.apiRoutes.entries()) {
    lines.push(
      `import * as api${i} from ${JSON.stringify(join(args.root, args.routesDir, route.file))};`,
    );
  }
  const modules: { key: string; file: string; markdown?: boolean }[] = args.pages.map((page) =>
    page.markdown === true
      ? { key: page.pattern, file: page.file, markdown: true }
      : { key: page.pattern, file: page.file },
  );
  if (args.notfoundFile !== null) {
    modules.push({ key: "/404", file: args.notfoundFile });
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
    "const apiModules: Record<string, ApiModule> = {",
    ...args.apiRoutes.map(
      (route, i) => `  ${JSON.stringify(route.pattern)}: api${i} as unknown as ApiModule,`,
    ),
    "};",
    middlewareFile === null
      ? "export const middleware: Middleware | null = null;"
      : "export const middleware: Middleware | null = middlewareFn as unknown as Middleware;",
    ...renderFunctionsSource(args.appFile !== null),
  );
  return lines.join("\n");
}

export function loaderEntrySource(frameworkClient: string): string {
  return [
    "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
    `import { mountIslands } from ${JSON.stringify(frameworkClient)};`,
    "await mountIslands();",
    "",
  ].join("\n");
}

export function islandEntrySource(islandAbsFile: string): string {
  return [
    "// kamski build が生成する island エントリ。型検査は利用者プロジェクト側で行う。",
    `import def from ${JSON.stringify(islandAbsFile)};`,
    "export default def.definition.component;",
    "",
  ].join("\n");
}

function renderFunctionsSource(hasAppShell: boolean): string[] {
  return [
    "function renderOne(",
    "  pattern: string,",
    "  mod: RouteModule,",
    "  params: Record<string, string>,",
    "  props: Record<string, unknown>,",
    "  config: KamskiConfig,",
    "  request?: Request,",
    "): { title: string; meta: PageMeta | undefined; page: RenderedPage } {",
    "  const layoutChain = layoutPatternsFor(layoutPatterns, pattern).toReversed();",
    "  const composed = composePage(mod.default, { ...props, params, ...(request === undefined ? {} : { request }) }, layoutChain.length > 0);",
    "  // ページと layout で props の型が異なるため、合成中の型は VNode<any> に緩める。",
    "  let content: VNode<any> = composed.content;",
    "  for (const layoutPattern of layoutChain) {",
    "    content = h(layoutComponents[layoutPattern]!, { params, slots: composed.slots, data: mod.data }, content);",
    "  }",
    hasAppShell ? "  const wrapped = h(AppShell, null, content);" : "  const wrapped = content;",
    "  return {",
    "    meta: mod.meta,",
    "    page: renderPage(wrapped, { islandInfo }),",
    "    title: mod.title ?? config.title,",
    "  };",
    "}",
    "export async function renderAll(",
    "  config: KamskiConfig,",
    "): Promise<",
    "  ({ path: string; title: string; meta: PageMeta | undefined; page: RenderedPage } | { path: string; skipped: true })[]",
    "> {",
    "  const results: (",
    "    | { path: string; title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "    | { path: string; skipped: true }",
    "  )[] = [];",
    "  for (const [pattern, mod] of Object.entries(modules)) {",
    "    if (mod.prerender === false) { results.push({ path: pattern, skipped: true }); continue; }",
    "    let expanded: ExpandedPath[] = [{ path: pattern, params: {}, props: {} }];",
    "    if (pattern.includes('[')) {",
    "      if (mod.getStaticPaths === undefined) throw new Error(`dynamic route ${pattern} must export getStaticPaths`);",
    "      expanded = expandStaticPaths(pattern, await mod.getStaticPaths());",
    "    }",
    "    for (const { path, params, props } of expanded) {",
    "      results.push({ path, ...renderOne(pattern, mod, params, props, config) });",
    "    }",
    "  }",
    "  return results;",
    "}",
    "export async function renderRoute(",
    "  pattern: string,",
    "  pathname: string,",
    "  params: Record<string, string>,",
    "  config: KamskiConfig,",
    "): Promise<{ title: string; meta: PageMeta | undefined; page: RenderedPage } | { skipped: true }> {",
    "  const mod = modules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown page pattern: ${pattern}`);",
    "  if (mod.prerender === false) return { skipped: true };",
    "  let props: Record<string, unknown> = {};",
    "  let routeParams = params;",
    "  if (pattern.includes('[')) {",
    "    if (mod.getStaticPaths === undefined) throw new Error(`dynamic route ${pattern} must export getStaticPaths`);",
    "    const entry = expandStaticPaths(pattern, await mod.getStaticPaths()).find((e) => e.path === pathname);",
    "    if (entry !== undefined) {",
    "      props = entry.props;",
    "      routeParams = entry.params;",
    "    }",
    "  }",
    "  return renderOne(pattern, mod, routeParams, props, config);",
    "}",
    "export async function buildApiEndpoints(): Promise<ApiExecution[]> {",
    "  const results: ApiExecution[] = [];",
    "  for (const [pattern, mod] of Object.entries(apiModules)) {",
    "    results.push(await executeApiRoute(mod, pattern));",
    "  }",
    "  return results;",
    "}",
    "export async function renderRuntimeRoute(",
    "  pattern: string,",
    "  pathname: string,",
    "  params: Record<string, string>,",
    "  request: Request,",
    "  config: KamskiConfig,",
    "): Promise<{ title: string; meta: PageMeta | undefined; page: RenderedPage } | { skipped: true }> {",
    "  const mod = modules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown page pattern: ${pattern}`);",
    "  if (mod.prerender !== false) return { skipped: true };",
    "  let props: Record<string, unknown> = {};",
    "  let routeParams = params;",
    "  if (pattern.includes('[') && mod.getStaticPaths !== undefined) {",
    "    const entry = expandStaticPaths(pattern, await mod.getStaticPaths()).find((e) => e.path === pathname);",
    "    if (entry !== undefined) {",
    "      props = entry.props;",
    "      routeParams = entry.params;",
    "    }",
    "  }",
    "  return renderOne(pattern, mod, routeParams, props, config, request);",
    "}",
    "export async function executeRuntimeApiAt(",
    "  pattern: string,",
    "  params: Record<string, string>,",
    "  request: Request,",
    "): Promise<Response | null> {",
    "  const mod = apiModules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown api pattern: ${pattern}`);",
    "  return executeRuntimeApi(mod, pattern, { params, request });",
    "}",
    "export async function buildApiEndpointAt(",
    "  pattern: string,",
    "  params: Record<string, string>,",
    "  path: string,",
    "): Promise<ApiExecution> {",
    "  const mod = apiModules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown api pattern: ${pattern}`);",
    "  return executeApiRouteAt(mod, pattern, { params, path });",
    "}",
    "",
  ];
}

/**
 * 利用者プロジェクト向けのルート型（.kamski/types.d.ts の中身）。
 * パターンのリテラル型と、パターンごとの params の型を宣言する。
 * `*.md?raw` の宣言もここに置く：生成エントリが Markdown のソースを
 * 読むのに使い、利用者プロジェクトの型検査で解決できるようにする。
 */
export function routeTypesSource(args: {
  pages: { pattern: string }[];
  apiRoutes: { pattern: string }[];
}): string {
  return [
    "// kamski build が生成するルート型。手で編集しない。",
    'declare module "*.md?raw" {',
    "  const source: string;",
    "  export default source;",
    "}",
    "",
    'declare module "@kamski-js/frontend/routes" {',
    `  export type RoutePath = ${unionOfPatterns(args.pages.map((page) => page.pattern))};`,
    `  export type ApiPath = ${unionOfPatterns(args.apiRoutes.map((route) => route.pattern))};`,
    "  export interface RouteParamsMap {",
    ...args.pages.map(
      (page) => `    ${JSON.stringify(page.pattern)}: ${paramsTypeFor(page.pattern)};`,
    ),
    "  }",
    "  export type RouteParams<P extends RoutePath> = RouteParamsMap[P];",
    "}",
    "",
  ].join("\n");
}

function unionOfPatterns(patterns: string[]): string {
  return patterns.length === 0
    ? "never"
    : patterns.map((pattern) => JSON.stringify(pattern)).join(" | ");
}

function paramsTypeFor(pattern: string): string {
  const names: string[] = [];
  for (const segment of pattern.split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      names.push(segment.slice(4, -1));
    } else if (segment.startsWith("[") && segment.endsWith("]")) {
      names.push(segment.slice(1, -1));
    }
  }
  if (names.length === 0) {
    return "Record<string, never>";
  }
  return `{ ${names.map((name) => `${JSON.stringify(name)}: string`).join("; ")} }`;
}

export function workerEntrySource(args: {
  frameworkCloudflare: string;
  config: KamskiConfig;
  pages: string[];
  apis: string[];
  hasNotfound: boolean;
}): string {
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { createWorker } from ${JSON.stringify(args.frameworkCloudflare)};`,
    'import * as entry from "../server/entry-server.js";',
    "export default createWorker({",
    `  apis: ${JSON.stringify(args.apis)},`,
    `  config: ${JSON.stringify(args.config)},`,
    "  entry,",
    `  hasNotfound: ${args.hasNotfound},`,
    `  pages: ${JSON.stringify(args.pages)},`,
    "});",
    "",
  ].join("\n");
}

export function wranglerConfigSource(args: { name: string; assetsDir: string }): string {
  return `${JSON.stringify(
    {
      assets: {
        binding: "ASSETS",
        directory: args.assetsDir,
        html_handling: "none",
        run_worker_first: true,
      },
      compatibility_date: "2025-01-01",
      main: "worker.ts",
      name: args.name,
    },
    null,
    2,
  )}\n`;
}
