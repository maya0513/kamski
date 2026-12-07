/**
 * ビルドの補助部品。buildApp 本体から切り出した、結果の振り分けと
 * 型付きクライアントの書き出しを置く（build.ts の行数予算のため
 * でもあるが、責務としても独立している）。
 */
import { existsSync } from "node:fs";
import { cp, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { clientModuleSource } from "./client-module.ts";
import type { KamskiConfig } from "../config.ts";
import type { PageMeta } from "../routing/manifest.ts";
import type { RenderedPage } from "../render/render.ts";

/** 描画できたルート1件（renderAll の成功側）。 */
export interface RenderedRoute {
  path: string;
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

/** 生成エントリの renderAll が返す1件（成功かスキップか）。 */
export type RenderAllItem = RenderedRoute | { path: string; skipped: true; note?: string };

/** ディレクトリ配下のファイルを相対パスで再帰的に列挙する（ソート済み）。 */
export async function scanFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true }),
    files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const sub of await scanFiles(full)) {
        files.push(join(entry.name, sub));
      }
    } else {
      files.push(entry.name);
    }
  }
  return files.toSorted();
}

/**
 * 公開ディレクトリ（public）を outDir へ複写し、書き出した相対パスを
 * written へ足す。公開ディレクトリが無ければ何もしない。
 */
export async function copyPublicFiles(args: {
  root: string;
  publicDir: string;
  outDir: string;
  written: string[];
}): Promise<void> {
  const publicAbs = join(args.root, args.publicDir);
  if (!existsSync(publicAbs)) {
    return;
  }
  const publicFiles = await scanFiles(publicAbs);
  await cp(publicAbs, args.outDir, { recursive: true });
  for (const file of publicFiles) {
    args.written.push(relative(args.root, join(args.outDir, file)));
  }
}

/** 描画結果を、描画できたルートとスキップ分に分ける。 */
export function partitionRendered(rendered: readonly RenderAllItem[]): {
  routes: RenderedRoute[];
  skipped: string[];
  notes: string[];
} {
  const routes: RenderedRoute[] = [];
  const skipped: string[] = [];
  const notes: string[] = [];
  for (const item of rendered) {
    if ("skipped" in item) {
      skipped.push(item.path);
      if (item.note !== undefined) {
        notes.push(item.note);
      }
    } else {
      routes.push(item);
    }
  }
  return { notes, routes, skipped };
}

/**
 * CSR ナビゲーションのスクリプトを文書に足す条件の振り分け。
 * 有効化されていて、island のないページ（loader が出ないページ）
 * のときだけ navigationSrc を渡す。build・runtime・dev の3か所が
 * 同じ規則を使う。
 */
export function navigationSpread(args: {
  navigation: boolean;
  loaderSrc: string | undefined;
  islandCount: number;
}): { navigationSrc?: string } {
  if (args.navigation && args.loaderSrc !== undefined && args.islandCount === 0) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}

/**
 * 生成エントリに差し込む、load ページの明示キャッシュの配線。
 * 宣言の検証はエントリの読み込み時に行い（不正な宣言は起動時に
 * 落ちる）、無効化の窓口として invalidatePageCache を公開する。
 */
export function pageCacheSource(): string[] {
  return [
    "const pageCacheDecls = new Map<string, { ttlMs: number; tags: string[] }>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    "  }",
    "}",
    "const pageCache = new PageCache<{ title: string; meta: PageMeta | undefined; page: RenderedPage }>();",
    "export function invalidatePageCache(tags: string[]): void {",
    "  pageCache.invalidateTags(tags);",
    "}",
  ];
}

/**
 * 生成エントリに差し込む、フィードの組み立て。宣言を集めて形を
 * 検証し、共有 ctx で items を実行して XML を返す renderFeeds を
 * 公開する。宣言が無ければ空の一覧を返すだけの形になる。
 */
export function feedsSource(feedsFiles: string[]): string[] {
  if (feedsFiles.length === 0) {
    return [
      "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
      "  return [];",
      "}",
    ];
  }
  return [
    "const feedDefinitions = [",
    ...feedsFiles.map((file, i) => `  assertFeedDefinition(feed${i}, ${JSON.stringify(file)}),`),
    "];",
    "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
    "  const ctx = await ensureCtx();",
    "  return Promise.all(feedDefinitions.map(async (definition) => renderFeed(definition, { ctx })));",
    "}",
  ];
}

/**
 * 生成エントリに差し込む、観測フックの用意。サーバ設定ファイルが
 * hooks を export していればそれを使い（オブジェクトでなければ
 * 落とす）、無ければ null。dispatcher へは executeBackend 経由で
 * 渡り、ランタイムへはこの export 自体が渡る。
 */
export function hooksSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return ["export const hooks: RuntimeHooks | null = null;"];
  }
  return [
    'const hooksExport: unknown = Reflect.get(appServer, "hooks");',
    'if (hooksExport !== undefined && (typeof hooksExport !== "object" || hooksExport === null)) {',
    '  throw new Error("kamski server file hooks must be an object");',
    "}",
    "export const hooks: RuntimeHooks | null = (hooksExport ?? null) as RuntimeHooks | null;",
  ];
}

/**
 * 生成エントリに差し込む、バックエンドの組み立て。宣言から
 * ディスパッチ表を作り（重複とアクセス宣言の検査は backend 側の
 * createRouteEntries が担う）、ページとの競合をここで落とす。
 * executeBackend は統合ハンドラから呼ばれ、一致しなければ null を
 * 返して次へ渡す。OpenAPI が有効なら文書もここで生成する。
 */
export function backendSource(args: {
  pages: { pattern: string }[];
  endpointsFiles: string[];
  openapi: { title: string; version: string } | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [
      "export const endpointList: { file: string; method: string; path: string }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
      "  return null;",
      "}",
    ];
  }
  return [
    "const discoveredEndpoints: DiscoveredEndpoint[] = [",
    ...args.endpointsFiles.map(
      (file, i) =>
        `  { endpoint: endpoint${i} as unknown as DiscoveredEndpoint["endpoint"], file: ${JSON.stringify(file)} },`,
    ),
    "];",
    "const backendRoutes = createRouteEntries(discoveredEndpoints);",
    `assertNoEndpointConflicts(${JSON.stringify(args.pages.map((page) => page.pattern))}, backendRoutes);`,
    "export const endpointList: { file: string; method: string; path: string }[] =",
    "  discoveredEndpoints.map((found) => ({",
    "    file: found.file,",
    "    method: found.endpoint.method,",
    "    path: found.endpoint.path,",
    "  }));",
    args.openapi === null
      ? "export const openApiDocument: Record<string, unknown> | null = null;"
      : `export const openApiDocument: Record<string, unknown> | null = generateOpenApi(backendRoutes, ${JSON.stringify(args.openapi)});`,
    "export async function executeBackend(request: Request): Promise<Response | null> {",
    "  return dispatchRequest(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    ...(hooks === null ? {} : { hooks }),",
    "  });",
    "}",
  ];
}

/** 設定の openapi を生成エントリの引数へ写す。未設定なら null。 */
export function openapiArg(config: KamskiConfig): { title: string; version: string } | null {
  return config.openapi === undefined
    ? null
    : { title: config.openapi.title, version: config.openapi.version };
}

/**
 * 生成済みの OpenAPI 文書を outDir へ書き出す。文書がない（宣言の
 * ないアプリ）場合は、黙って省かず理由を notes に残す。
 */
export async function writeOpenApiDocument(args: {
  outDir: string;
  file: string | undefined;
  document: Record<string, unknown> | null;
  root: string;
  notes: string[];
  written: string[];
}): Promise<void> {
  if (args.document === null) {
    args.notes.push("openapi output was skipped: the app has no endpoints");
    return;
  }
  const target = join(args.outDir, args.file ?? "openapi.json");
  await writeFile(target, `${JSON.stringify(args.document, null, 2)}\n`);
  args.written.push(relative(args.root, target));
}

/**
 * 発見専用エントリのソース：エンドポイント宣言だけを import し、
 * { file, method, path } の一覧を export する。
 */
export function discoveryEntrySource(
  endpointsFiles: readonly string[],
  endpointsAbsDir: string,
): string {
  const lines = endpointsFiles.map(
    (file, i) => `import endpoint${i} from ${JSON.stringify(join(endpointsAbsDir, file))};`,
  );
  lines.push("export const endpointList = [");
  for (const [i, file] of endpointsFiles.entries()) {
    lines.push(
      `  { file: ${JSON.stringify(file)}, method: endpoint${i}.method, path: endpoint${i}.path },`,
    );
  }
  lines.push("];");
  return `${lines.join("\n")}\n`;
}

/** 発見専用エントリを束ねたモジュールの形。 */
export interface DiscoveryModule {
  endpointList: { file: string; method: string; path: string }[];
}

/** SSR バンドルを1つ作る関数の形（build と dev で組み立て方が違う）。 */
export type SsrBundleBuilder = (entry: string, outDir: string) => Promise<void>;

/**
 * 型付きクライアントを、サーバエントリのバンドルより前に生成する。
 * 完全なサーバエントリは island を含み、island は生成済みの
 * クライアント（.kamski/client.ts）を import するため、宣言の
 * 一覧は発見専用の小さなエントリを先に束ねて得る必要がある。
 * エンドポイントのないアプリでは何もしない。
 */
export async function generateClientModuleEarly(args: {
  workDir: string;
  endpointsFiles: readonly string[];
  endpointsAbsDir: string;
  buildBundle: SsrBundleBuilder;
}): Promise<void> {
  if (args.endpointsFiles.length === 0) {
    return;
  }
  const entry = join(args.workDir, "entry-discovery.ts");
  await writeFile(entry, discoveryEntrySource(args.endpointsFiles, args.endpointsAbsDir));
  const outDir = join(args.workDir, "discovery");
  await args.buildBundle(entry, outDir);
  const mod: unknown = await import(pathToFileURL(join(outDir, "entry-discovery.js")).href);
  const { endpointList } = mod as DiscoveryModule;
  await writeClientModule(args.workDir, endpointList, args.endpointsAbsDir);
}

/**
 * 型付きクライアント（.kamski/client.ts）を書き出す。
 * エンドポイントのないアプリでは生成しない。
 */
export async function writeClientModule(
  workDir: string,
  endpointList: readonly { file: string; method: string; path: string }[],
  endpointsAbsDir: string,
): Promise<void> {
  if (endpointList.length === 0) {
    return;
  }
  await writeFile(
    join(workDir, "client.ts"),
    clientModuleSource({
      endpoints: endpointList.map((ep) => ({
        absPath: join(endpointsAbsDir, ep.file),
        key: `${ep.method} ${ep.path}`,
        method: ep.method,
        path: ep.path,
      })),
    }),
  );
}
