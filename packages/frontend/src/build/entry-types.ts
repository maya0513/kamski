/**
 * 生成エントリのうち、型宣言（types.d.ts）と Cloudflare Workers の
 * 入口・wrangler 設定、クライアント側の loader / island エントリを
 * 組み立てる部分（entries.ts から分割）。
 * ルートの型は静的チェック用であり、実行時の経路とは独立している。
 */
import type { KamskiConfig } from "../config.ts";
/**
 * 利用者プロジェクト向けのルート型（.kamski/types.d.ts の中身）。
 * パターンのリテラル型と、パターンごとの params の型を宣言する。
 * `*.md?raw` の宣言もここに置く：生成エントリが Markdown のソースを
 * 読むのに使い、利用者プロジェクトの型検査で解決できるようにする。
 */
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
}): string {
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { createWorker } from ${JSON.stringify(args.frameworkCloudflare)};`,
    'import * as entry from "../server/entry-server.js";',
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

export function loaderEntrySource(
  frameworkClient: string,
  options?: { navigation?: boolean },
): string {
  const lines = [
    "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
  ];
  if (options?.navigation === true) {
    // CSR ナビゲーションの有効化は loader の生成で決める。ページ側の
    // HTML は、island のないページにも同じ loader を指すスクリプトを
    // 1つ置くだけでよい（renderDocument の navigationSrc）。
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

/**
 * 生成エントリの公開描画関数（renderAll / renderRoute /
 * renderRuntimeRoute）のソース。entries.ts の renderFunctionsSource
 * が作る内部関数（composeTree / renderOne / outcomeToResult /
 * outcomeToStream）の上に立つ。
 */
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
    "    if (mod.prerender === false) { results.push({ path: pattern, skipped: true }); continue; }",
    "    let expanded: ExpandedPath[] = [{ params: {}, path: pattern }];",
    "    if (pattern.includes('[')) {",
    "      if (mod.getStaticPaths === undefined) throw new Error(`dynamic route ${pattern} must export getStaticPaths`);",
    "      expanded = expandStaticPaths(pattern, await mod.getStaticPaths());",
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
    "  if (mod.prerender === false) return { skipped: true };",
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
    "  if (mod.prerender !== false) return { skipped: true };",
    "  // ストリーミングページはページキャッシュを通らない（部分的に",
    "  // 描いた HTML を保存する意味がなく、境界のタスクは要求ごとに",
    "  // 走るべきものである）。CSR ナビゲーションの要求",
    "  // （x-kamski-navigation ヘッダ）には、差し替え用スクリプトを",
    "  // 実行できないため解決済み HTML を返す。",
    '  const wantsStream = mod.streaming === true && request.headers.get("x-kamski-navigation") === null;',
    "  const cacheDecl = mod.streaming === true ? undefined : pageCacheDecls.get(pattern);",
    "  if (cacheDecl !== undefined && requestMayUseCache(request)) {",
    "    const key = cacheKeyFor(pattern, _pathname);",
    "    const hit = pageCache.get(key, Date.now());",
    "    if (hit !== undefined) return hit;",
    "    const outcome = await runLoad(pattern, mod, params, request);",
    "    const result = await outcomeToResult(pattern, mod, params, outcome, config, request);",
    '    if ("page" in result) {',
    "      pageCache.set(key, result, { now: Date.now(), tags: cacheDecl.tags, ttlMs: cacheDecl.ttlMs });",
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
