import type { KamskiConfig } from "../config.ts";
export function routeTypesSource(args: { pages: { pattern: string }[] }): string {
  return [
    "// kamski build が生成するルート型。手で編集しない。",
    'declare module "*.md?raw" {',
    "  const source: string;",
    "  export default source;",
    "}",
    "",
    'declare module "@kamski-js/frontend/routes" {',
    `  export type RoutePath = ${unionOfPatterns(args.pages.map((page) => page.pattern))};`,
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
  hasNotfound: boolean;
  hasError: boolean;
  entryModule?: string;
}): string {
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { createWorker } from ${JSON.stringify(args.frameworkCloudflare)};`,
    `import * as entry from ${JSON.stringify(args.entryModule ?? "../server/entry-server.js")};`,
    "export default createWorker({",
    `  config: ${JSON.stringify(args.config)},`,
    "  entry,",
    `  hasError: ${args.hasError},`,
    `  hasNotfound: ${args.hasNotfound},`,
    `  pages: ${JSON.stringify(args.pages)},`,
    "});",
    "",
  ].join("\n");
}

export function serverEntryTypesSource(frameworkInternal: string): string {
  return [
    "// kamski build が生成するサーバエントリの型宣言。手で編集しない。",
    `import type { RuntimeEntry, ServerEntryModule } from ${JSON.stringify(frameworkInternal)};`,
    "",
    'export const bindEnv: NonNullable<ServerEntryModule["bindEnv"]>;',
    'export const endpointList: ServerEntryModule["endpointList"];',
    'export const enumerateStaticPaths: ServerEntryModule["enumerateStaticPaths"];',
    'export const executeBackend: ServerEntryModule["executeBackend"];',
    'export const features: ServerEntryModule["features"];',
    'export const getCtx: NonNullable<RuntimeEntry["getCtx"]>;',
    'export const hooks: ServerEntryModule["hooks"];',
    "export function invalidatePageCache(tags: string[]): Promise<void>;",
    'export const middleware: ServerEntryModule["middleware"];',
    'export const openApiDocument: ServerEntryModule["openApiDocument"];',
    'export const pageModes: ServerEntryModule["pageModes"];',
    'export const renderAll: ServerEntryModule["renderAll"];',
    'export const renderFeeds: ServerEntryModule["renderFeeds"];',
    'export const renderRoute: ServerEntryModule["renderRoute"];',
    'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    "",
  ].join("\n");
}

export function loaderEntrySource(
  frameworkClient: string,
  options?: { navigation?: boolean },
): string {
  const lines = [
    "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
  ];
  if (options?.navigation === true) {
    lines.push(
      `import { installClientNavigation, mountIslands } from ${JSON.stringify(frameworkClient)};`,
      "installClientNavigation();",
      "await mountIslands();",
      "",
    );
  } else {
    lines.push(
      `import { mountIslands } from ${JSON.stringify(frameworkClient)};`,
      "await mountIslands();",
      "",
    );
  }
  return lines.join("\n");
}

export function islandEntrySource(islandAbsFile: string): string {
  return [
    "// kamski build が生成する island エントリ。型検査は利用者プロジェクト側で行う。",
    `import def from ${JSON.stringify(islandAbsFile)};`,
    "export default def.definition.component;",
    "",
  ].join("\n");
}

export function cloudflareConfigSource(args: {
  name: string;
  kvBindings?: string[] | undefined;
  d1Bindings?: string[] | undefined;
}): string {
  return [
    "// kamski build が生成する cf 用設定。手で編集しない。",
    'import { bindings, defineConfig } from "cf/config";',
    "",
    "export default defineConfig({",
    "\tworker: {",
    `\t\tname: ${JSON.stringify(args.name)},`,
    '\t\tcompatibilityDate: "2025-01-01",',
    '\t\tentrypoint: "worker.ts",',
    "\t\tassets: {",
    '\t\t\thtmlHandling: "none",',
    "\t\t\trunWorkerFirst: true,",
    "\t\t},",
    "\t\tenv: {",
    "\t\t\tASSETS: bindings.assets(),",
    ...(args.kvBindings ?? []).map((name) => `\t\t\t${name}: bindings.kv(),`),
    ...(args.d1Bindings ?? []).map((name) => `\t\t\t${name}: bindings.d1(),`),
    "\t\t},",
    "\t},",
    "});",
    "",
  ].join("\n");
}

export function wranglerConfigSource(args: { assetsDir: string }): string {
  return [
    "// kamski build が生成する wrangler 用設定。手で編集しない。",
    'import { defineWranglerConfig } from "wrangler/experimental-config";',
    "",
    "export default defineWranglerConfig({",
    `\tassetsDirectory: ${JSON.stringify(args.assetsDir)},`,
    "});",
    "",
  ].join("\n");
}

export function cloudflarePackageJsonSource(args: { name: string }): string {
  return `${JSON.stringify(
    {
      name: args.name,
      private: true,
      type: "module",
      devDependencies: {
        cf: "^1.1.0",
        wrangler: "^4.173.1",
      },
    },
    null,
    2,
  )}\n`;
}

export function runtimeFunctionsSource(): string[] {
  return [
    "export async function renderAll(",
    "  config: KamskiConfig,",
    "): Promise<",
    "  (",
    "    | { path: string; title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "    | { path: string; skipped: true; note?: string }",
    "  )[]",
    "> {",
    "  const results: (",
    "    | { path: string; title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "    | { path: string; skipped: true; note?: string }",
    "  )[] = [];",
    "  for (const [pattern, mod] of Object.entries(modules)) {",
    '    if (mod.mode === "ssr") { results.push({ path: pattern, skipped: true }); continue; }',
    "    let expanded: ExpandedPath[] = [{ params: {}, path: pattern }];",
    "    if (pattern.includes('[')) {",
    "      expanded = await expandPattern(pattern, mod);",
    "    }",
    "    for (const { params, path } of expanded) {",
    '      const outcome = await runLoad(pattern, mod, params, new Request(new URL(path, "http://localhost")));',
    '      if (outcome.kind === "redirect") {',
    "        results.push({",
    "          note: `load for ${path} returned a redirect to ${outcome.url}; redirects cannot be represented in static output, so the page was skipped`,",
    "          path,",
    "          skipped: true,",
    "        });",
    "        continue;",
    "      }",
    '      if (outcome.kind === "notfound") {',
    "        results.push({",
    "          note: `load for ${path} returned notFound(); the page was skipped in static output`,",
    "          path,",
    "          skipped: true,",
    "        });",
    "        continue;",
    "      }",
    "      results.push({ path, ...(await renderOne(pattern, mod, params, outcome.props, config)) });",
    "    }",
    "  }",
    "  return results;",
    "}",
    "async function expandPattern(pattern: string, mod: RouteModule): Promise<ExpandedPath[]> {",
    "  if (mod.getStaticPaths === undefined) throw new Error(`dynamic route ${pattern} must export getStaticPaths`);",
    "  return expandStaticPaths(pattern, await mod.getStaticPaths({ ctx: await ensureCtx() }));",
    "}",
    "export async function enumerateStaticPaths(): Promise<Record<string, ExpandedPath[]>> {",
    "  const out: Record<string, ExpandedPath[]> = {};",
    "  for (const [pattern, mod] of Object.entries(modules)) {",
    "    if (!pattern.includes('[') || mod.mode === \"ssr\") continue;",
    "    out[pattern] = await expandPattern(pattern, mod);",
    "  }",
    "  return out;",
    "}",
    "export async function renderRoute(",
    "  pattern: string,",
    "  pathname: string,",
    "  params: Record<string, string>,",
    "  config: KamskiConfig,",
    "): Promise<",
    "  | { title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "  | { skipped: true }",
    "  | { redirect: { url: string; status: number } }",
    "  | { notfound: true }",
    "> {",
    "  const mod = modules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown page pattern: ${pattern}`);",
    '  if (mod.mode === "ssr") return { skipped: true };',
    '  const outcome = await runLoad(pattern, mod, params, new Request(new URL(pathname, "http://localhost")));',
    "  return outcomeToResult(pattern, mod, params, outcome, config);",
    "}",
    "export async function renderRuntimeRoute(",
    "  pattern: string,",
    "  _pathname: string,",
    "  params: Record<string, string>,",
    "  request: Request,",
    "  config: KamskiConfig,",
    "): Promise<",
    "  | { title: string; meta: PageMeta | undefined; page: RenderedPage }",
    "  | { stream: RuntimeStreamResult }",
    "  | { skipped: true }",
    "  | { redirect: { url: string; status: number } }",
    "  | { notfound: true }",
    "> {",
    "  const mod = modules[pattern];",
    "  if (mod === undefined) throw new Error(`unknown page pattern: ${pattern}`);",
    '  if (mod.mode !== "ssr") return { skipped: true };',
    "  // ストリーミングページはページキャッシュを通らない（部分的に",
    "  // 描いた HTML を保存する意味がなく、境界のタスクは要求ごとに",
    "  // 走るべきものである）。CSR ナビゲーションの要求",
    "  // （x-kamski-navigation ヘッダ）には、差し替え用スクリプトを",
    "  // 実行できないため解決済み HTML を返す。",
    '  const wantsStream = mod.streaming === true && request.headers.get("x-kamski-navigation") === null;',
    "  const cacheDecl = mod.streaming === true ? undefined : pageCacheDecls.get(pattern);",
    "  if (cacheDecl !== undefined && requestMayUseCache(request)) {",
    "    const key = cacheKeyFor(pattern, _pathname);",
    "    const hit = await ensurePageCacheStore().get(key);",
    "    if (hit !== undefined) return hit;",
    "    const outcome = await runLoad(pattern, mod, params, request);",
    "    const result = await outcomeToResult(pattern, mod, params, outcome, config, request);",
    '    if ("page" in result) {',
    "      await ensurePageCacheStore().set(key, result, { tags: cacheDecl.tags, ttlMs: cacheDecl.ttlMs });",
    "    }",
    "    return result;",
    "  }",
    "  const outcome = await runLoad(pattern, mod, params, request);",
    "  if (wantsStream) {",
    "    return outcomeToStream(pattern, mod, params, outcome, config, request);",
    "  }",
    "  return outcomeToResult(pattern, mod, params, outcome, config, request);",
    "}",
    "",
  ];
}

export function ctxSource(hasServerFile: boolean): string[] {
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
