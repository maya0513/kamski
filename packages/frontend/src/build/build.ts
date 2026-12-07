/**
 * 静的ビルド：routes/ を走査し、prerender 可能なルートをすべて SSR で
 * HTML に描画し、クライアント loader は island を使うページがある
 * 場合にだけバンドルする。ページのデータは load（サーバ側でのみ
 * 実行される）が具体パスごとに用意する。
 *
 * 習った相手：Astro（デフォルトで SSG、ルートごとの prerender
 * オプトアウト、getStaticPaths）、Fresh（islands/ を走査して
 * クライアントバンドルを作る）、Sol（CLI が統括する：
 * manifest → render → assets）。
 *
 * バックエンドは @kamski-js/backend のエンドポイント宣言
 * （endpoints/）に一本化した。ビルドは宣言を発見して生成エントリへ
 * 束ね、実行時は1つの統合ハンドラがエンドポイントとページを振り
 * 分ける（runtime.ts）。サーバ設定ファイル（kamski.server.ts）の
 * createCtx が用意する ctx は、エンドポイントと load で共有する。
 */
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { collectBackendInputs } from "./backend-inputs.ts";
import { writeBuildExtras, writeRenderedPages, writeServerEntry } from "./build-outputs.ts";
import { writeCloudflareOutput } from "../server/cloudflare-files.ts";
import { generateImages } from "./image-generation.ts";
import type { DispatchHooks } from "@kamski-js/backend";
import { type KamskiConfig, resolveConfig } from "../config.ts";
import { islandNameFromFile } from "../render/island.ts";
import { loadVite } from "./lazy-vite.ts";
import { buildRouteManifest, type RouteManifest } from "../routing/manifest.ts";
import type { Middleware } from "../routing/middleware.ts";
import type { RuntimeRenderResult } from "../routing/runtime.ts";
import {
  copyPublicFiles,
  generateClientModuleEarly,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type RenderAllItem,
} from "./build-helpers.ts";

export { scanFiles } from "./build-helpers.ts";
import { islandEntrySource, loaderEntrySource } from "./server-entry.ts";

export { clientModuleSource } from "./client-module.ts";
export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "./server-entry.ts";
export interface BuildResult {
  written: string[];
  skipped: string[];
  /** バックエンドのエンドポイント宣言の一覧（method と宣言パスの順）。 */
  endpoints: { file: string; method: string; path: string }[];
  notes: string[];
  outDir: string;
}

export interface ServerEntryModule {
  renderAll(config: KamskiConfig): Promise<RenderAllItem[]>;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  /** バックエンドのディスパッチ。一致しなければ null（次へ渡す）。 */
  executeBackend(request: Request): Promise<Response | null>;
  /** フィード宣言を実行し、出力パスと XML の組を返す。宣言が無ければ空。 */
  renderFeeds(): Promise<{ path: string; xml: string }[]>;
  /** Workers アダプタが env を渡す窓口（生成エントリは常に export する）。 */
  bindEnv?(env: unknown): void;
  endpointList: { file: string; method: string; path: string }[];
  features: { endpointCount: number; hasLoad: boolean };
  middleware: Middleware | null;
  /** サーバ設定ファイルが export した観測フック。無ければ null。 */
  hooks: DispatchHooks | null;
  /** 設定で有効化した場合に生成された OpenAPI 文書。無ければ null。 */
  openApiDocument: Record<string, unknown> | null;
}

export async function loadAppConfig(root: string): Promise<KamskiConfig> {
  const configFile = join(root, "kamski.config.ts");
  if (!existsSync(configFile)) {
    return resolveConfig();
  }
  const { loadConfigFromFile } = await loadVite();
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configFile);
  // LoadConfigFromFile が null を返すのは設定ファイルを解決できない
  // 場合だけであり、存在する明示的な .ts パスでは代わりに例外を投げる
  // （vite-plus 1.8 で実測：なし・空・不正のいずれも例外）。
  // したがってここでは結果は非 null である。
  const { config } = loaded as { config: Partial<KamskiConfig> };
  return resolveConfig(config);
}

/** ビルド済みアプリの読み込み結果。Node / Bun アダプタの組み立てで共用する。 */
export interface BuiltApp {
  config: KamskiConfig;
  entry: ServerEntryModule;
  manifest: RouteManifest;
}

/**
 * アプリをビルドし、設定・マニフェスト・生成エントリを読み込む。
 * アダプタ（server.ts / bun.ts）の組み立て手順の共通部分であり、
 * 違うのはその先（listen の仕方と静的解決）だけである。
 */
export async function buildAndLoadApp(root: string): Promise<BuiltApp> {
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = (await import(pathToFileURL(bundleFile).href)) as ServerEntryModule;
  return { config, entry, manifest };
}

export function frameworkEntries(here: string = join(import.meta.dirname, "..")): {
  index: string;
  client: string;
  internal: string;
} {
  const index = existsSync(join(here, "index.ts"))
      ? join(here, "index.ts")
      : join(here, "index.js"),
    client = existsSync(join(here, "client", "client.ts"))
      ? join(here, "client", "client.ts")
      : join(here, "client", "client.js"),
    internal = existsSync(join(here, "internal.ts"))
      ? join(here, "internal.ts")
      : join(here, "internal.js");
  return { client, index, internal };
}

/** SSR エントリを1つ束ねる（サーバエントリと発見専用エントリで同じ設定を使う）。 */
async function buildServerBundle(args: {
  alias: { find: string | RegExp; replacement: string }[];
  entry: string;
  outDir: string;
  root: string;
}): Promise<void> {
  const { build: viteBuild } = await loadVite();
  await viteBuild({
    build: { emptyOutDir: true, outDir: args.outDir, ssr: args.entry },
    configFile: false,
    // @preact/signals は preact と同じくアプリ側が供給する外部として
    // 扱い、バンドルへ取り込まない。取り込むと、Node 側が読み込む実体と
    // 二重に preact の options を書き換え、SSR が壊れる（Cycle detected）。
    ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    resolve: { alias: args.alias },
    root: args.root,
  });
}

async function scanFeedFiles(root: string, config: KamskiConfig): Promise<string[]> {
  const files = await scanFiles(join(root, config.feedsDir));
  return files.filter((file) => file.endsWith(".ts"));
}

export async function buildApp(rootInput: string): Promise<BuildResult> {
  const root = resolve(rootInput),
    config = await loadAppConfig(root),
    routesAbs = join(root, config.routesDir),
    islandsAbs = join(root, config.islandsDir),
    outDir = join(root, config.outDir),
    workDir = join(root, ".kamski"),
    framework = frameworkEntries(),
    routeFiles = await scanFiles(routesAbs),
    manifest = buildRouteManifest(routeFiles),
    pages = manifest.routes,
    backendInputs = await collectBackendInputs(root, config),
    feedsFiles = await scanFeedFiles(root, config),
    allIslandFiles = await scanFiles(islandsAbs),
    islandFiles = allIslandFiles.filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));

  const seenIslandNames = new Set<string>();
  for (const file of islandFiles) {
    const name = islandNameFromFile(file);
    if (seenIslandNames.has(name)) {
      throw new Error(`duplicate island name "${name}" (from ${file})`);
    }
    seenIslandNames.add(name);
  }

  await rm(workDir, { force: true, recursive: true });
  await mkdir(workDir, { recursive: true });

  // 画像は生成エントリのバンドルより前に生成する（生成エントリが
  // マニフェストを取り込むため）。変種は staging（.kamski/images）
  // に置き、出力への写しはページ書き出しの後に行う。
  const images = await generateImages({
    config,
    frameworkInternal: framework.internal,
    manifestFile: join(workDir, "images.ts"),
    root,
    stagingDir: workDir,
  });

  const alias: { find: string | RegExp; replacement: string }[] = [
    { find: "@kamski-js/frontend/client", replacement: framework.client },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
  ];
  if (backendInputs.backend !== null) {
    alias.push({ find: /^@kamski-js\/backend$/u, replacement: backendInputs.backend.index });
  }

  // 型付きクライアントはサーバエントリのバンドルより前に生成する
  // （island が .kamski/client.ts を import するため）。
  await generateClientModuleEarly({
    buildBundle: async (entry, bundleOutDir) => {
      await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
    },
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    endpointsFiles: backendInputs.endpointsFiles,
    workDir,
  });

  const serverEntry = await writeServerEntry({
    backendInputs,
    config,
    feedsFiles,
    framework,
    islandFiles,
    islandsAbs,
    manifest,
    pages,
    root,
    workDir,
  });

  await buildServerBundle({ alias, entry: serverEntry, outDir: join(workDir, "server"), root });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = serverModuleImport as ServerEntryModule;
  const { routes, skipped, notes } = partitionRendered(await serverModule.renderAll(config));
  const feedOutputs = await serverModule.renderFeeds();

  const written: string[] = [];
  const usedIslandNames = new Set(routes.flatMap((r) => r.page.islands.map((i) => i.name)));
  // CSR ナビゲーションが有効なら、island のないアプリでも loader が要る。
  const navigation = config.clientNavigation === true;
  const loaderSrc =
    usedIslandNames.size > 0 || navigation
      ? await buildClientAssets({
          root,
          workDir,
          outDir,
          islandFiles,
          islandsAbs,
          usedIslandNames,
          frameworkClient: framework.client,
          alias,
          written,
          navigation,
        })
      : undefined;

  await writeRenderedPages({
    config,
    loaderSrc,
    navigation,
    outDir,
    root,
    routes,
    written,
  });
  await copyPublicFiles({ outDir, publicDir: config.publicDir, root, written });
  await writeBuildExtras({
    feedOutputs,
    imageFiles: images.files,
    outDir,
    pagePaths: routes.map((route) => route.path),
    root,
    site: config.site,
    stagingDir: workDir,
    written,
  });
  await writeCloudflareOutput({
    config,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
    root,
    workDir,
  });
  if (config.openapi !== undefined) {
    await writeOpenApiDocument({
      document: serverModule.openApiDocument,
      file: config.openapi.file,
      notes,
      outDir,
      root,
      written,
    });
  }
  const endpoints = serverModule.endpointList.toSorted((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
  );
  const sortedWritten = written.toSorted();
  return { endpoints, notes, outDir, skipped, written: sortedWritten };
}

interface ClientAssetsArgs {
  root: string;
  workDir: string;
  outDir: string;
  islandFiles: string[];
  islandsAbs: string;
  usedIslandNames: Set<string>;
  frameworkClient: string;
  alias: { find: string | RegExp; replacement: string }[];
  written: string[];
  /** CSR ナビゲーションの有効化（loader に横取りを入れ込む）。 */
  navigation: boolean;
}

interface ViteBuildOutput {
  output: { fileName: string }[];
}

async function buildClientAssets(args: ClientAssetsArgs): Promise<string> {
  // Island ごとのモジュール（使われている island の分だけ）。
  const islandInputs: Record<string, string> = {};
  for (const file of args.islandFiles) {
    const name = islandNameFromFile(file);
    if (args.usedIslandNames.has(name)) {
      const entry = join(args.workDir, `entry-island-${name}.tsx`);
      await writeFile(entry, islandEntrySource(join(args.islandsAbs, file)));
      islandInputs[`islands/${name}`] = entry;
    }
  }
  // Loader 本体（ペイロードを読み、モジュールを個別に読み込む）。
  const loaderEntry = join(args.workDir, "entry-client.tsx");
  await writeFile(
    loaderEntry,
    loaderEntrySource(args.frameworkClient, { navigation: args.navigation }),
  );
  // Loader と island は1回の lib ビルドで作る。アプリ形式のビルドは
  // Entry の export を落としてしまうため（island モジュールは default
  // Export が本体）、lib 形式で export を残す。1回にまとめるのは、
  // Preact を共有チャンクに1つだけ置くためでもある：loader と island
  // で preact の実体が分かれると、@preact/signals のフックが描画側の
  // 状態に繋がらず、ハイドレーションが壊れる。
  const { build: viteBuild } = await loadVite();
  const assetsDir = join(args.outDir, "assets"),
    frameworkDir = join(dirname(args.frameworkClient), ".."),
    clientBuild = (await viteBuild({
      root: args.root,
      configFile: false,
      publicDir: false,
      logLevel: "warn",
      oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
      resolve: { alias: args.alias },
      build: {
        outDir: assetsDir,
        emptyOutDir: true,
        lib: { entry: { client: loaderEntry, ...islandInputs }, formats: ["es"] },
        rolldownOptions: {
          // クライアント成果物はブラウザへ配信されるため最小化する
          // （build.minify は lib 形式では効かないため、こちらで指定
          // する。サーバエントリはスタックトレースの可読性を優先
          // して最小化しない）。
          output: { entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js", minify: true },
          // フレームワーク自身のモジュールはトップレベルの副作用を
          // 持たない（barrel が束ねる描画・Markdown 等も同じ）。その
          // 前提をバンドラに伝えると、island が defineIsland
          // だけを取り込んでも、サーバ専用の marked や
          // 描画ライブラリがクライアント側へ混入しなくなる。
          // 対象はフレームワークの置き場だけで、利用者の
          // コードや依存パッケージ（@preact/signals のような副作用
          // 前提のもの）は従来通りの扱いになる。
          treeshake: {
            moduleSideEffects: (id: string): boolean => {
              const path = id.replace(/\?.*$/u, "");
              return !path.startsWith(`${frameworkDir}/`);
            },
          },
        },
      },
    })) as ViteBuildOutput[];
  for (const built of clientBuild) {
    for (const item of built.output) {
      args.written.push(relative(args.root, join(assetsDir, item.fileName)));
    }
  }
  return "/assets/client.js";
}
