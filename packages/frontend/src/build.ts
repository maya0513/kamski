/**
 * 静的ビルド：routes/ を走査し、prerender 可能なルートをすべて SSR で
 * HTML に描画し、クライアント loader は island を使うページがある
 * 場合にだけバンドルする。
 *
 * 習った相手：Astro（デフォルトで SSG、ルートごとの prerender
 * オプトアウト、getStaticPaths）、Fresh（islands/ を走査して
 * クライアントバンドルを作る）、Sol（CLI が統括する：
 * manifest → render → assets）。
 *
 * バックエンド方針（ユーザーと決めた Astro 流）：kamski はバック
 * エンドを持たない。ルートハンドラは Web 標準の Request を受け取り
 * props を返すだけ。それ以上はこの境界の向こう側のアプリの仕事。
 */
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfigFromFile, build as viteBuild } from "vite-plus";
import { writeCloudflareOutput } from "./cloudflare-files.ts";
import { type KamskiConfig, resolveConfig } from "./config.ts";
import { islandNameFromFile } from "./island.ts";
import { buildRouteManifest, type ApiExecution, type PageMeta } from "./manifest.ts";
import type { Middleware } from "./runtime-api.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "./entries.ts";

export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "./entries.ts";
import { type RenderedPage, renderDocument } from "./render.ts";

export interface BuildResult {
  written: string[];
  skipped: string[];
  endpoints: { path: string; file: string; contentType: string | null }[];
  notes: string[];
  outDir: string;
}

interface RenderedRoute {
  path: string;
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

export interface ServerEntryModule {
  renderAll(
    config: KamskiConfig,
  ): Promise<
    (
      | { path: string; title: string; meta: PageMeta | undefined; page: RenderedPage }
      | { path: string; skipped: true }
    )[]
  >;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<{ title: string; meta: PageMeta | undefined; page: RenderedPage } | { skipped: true }>;
  buildApiEndpoints(): Promise<ApiExecution[]>;
  buildApiEndpointAt(
    pattern: string,
    concrete: { params: Record<string, string>; path: string },
  ): Promise<ApiExecution>;
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<{ title: string; meta: PageMeta | undefined; page: RenderedPage } | { skipped: true }>;
  executeRuntimeApiAt(
    pattern: string,
    params: Record<string, string>,
    request: Request,
  ): Promise<Response | null>;
  middleware: Middleware | null;
}

export async function loadAppConfig(root: string): Promise<KamskiConfig> {
  const configFile = join(root, "kamski.config.ts");
  if (!existsSync(configFile)) {
    return resolveConfig();
  }
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configFile);
  // LoadConfigFromFile が null を返すのは設定ファイルを解決できない
  // 場合だけであり、存在する明示的な .ts パスでは代わりに例外を投げる
  // （vite-plus 1.8 で実測：なし・空・不正のいずれも例外）。
  // したがってここでは結果は非 null である。
  const { config } = loaded as { config: Partial<KamskiConfig> };
  return resolveConfig(config);
}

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

export function frameworkEntries(here: string = import.meta.dirname): {
  index: string;
  client: string;
} {
  const index = existsSync(join(here, "index.ts"))
      ? join(here, "index.ts")
      : join(here, "index.js"),
    client = existsSync(join(here, "client.ts"))
      ? join(here, "client.ts")
      : join(here, "client.js");
  return { client, index };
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
    pages = manifest.routes.filter((r) => r.kind === "page"),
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

  const serverEntry = join(workDir, "entry-server.tsx");
  await writeFile(
    serverEntry,
    serverEntrySource({
      apiRoutes: manifest.routes.filter((r) => r.kind === "api"),
      appFile: manifest.appFile,
      frameworkIndex: framework.index,
      islandFiles,
      islandsAbsDir: islandsAbs,
      layouts: manifest.layouts,
      middlewareFile: manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
      notfoundFile: manifest.notfoundFile,
      pages,
      root,
      routesDir: config.routesDir,
    }),
  );

  await writeFile(
    join(workDir, "types.d.ts"),
    routeTypesSource({
      apiRoutes: manifest.routes.filter((r) => r.kind === "api"),
      pages,
    }),
  );

  const alias = [
    { find: "@kamski-js/frontend/client", replacement: framework.client },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
  ];
  await viteBuild({
    build: { emptyOutDir: true, outDir: join(workDir, "server"), ssr: serverEntry },
    configFile: false,
    // @preact/signals は preact と同じくアプリ側が供給する外部として
    // 扱い、バンドルへ取り込まない。取り込むと、Node 側が読み込む実体と
    // 二重に preact の options を書き換え、SSR が壊れる（Cycle detected）。
    ssr: { external: ["@preact/signals", "@preact/signals-core"] },

    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    resolve: { alias },
    root,
  });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = serverModuleImport as ServerEntryModule;
  const rendered = await serverModule.renderAll(config);
  const routes: RenderedRoute[] = [];
  const skipped: string[] = [];
  for (const item of rendered) {
    if ("skipped" in item) {
      skipped.push(item.path);
    } else {
      routes.push(item);
    }
  }

  const written: string[] = [];
  const usedIslandNames = new Set(routes.flatMap((r) => r.page.islands.map((i) => i.name)));
  const loaderSrc =
    usedIslandNames.size > 0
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
        })
      : undefined;

  for (const route of routes) {
    const html = renderDocument({
        lang: config.lang,
        page: route.page,
        title: route.title,
        ...(route.meta === undefined ? {} : { meta: route.meta }),
        ...(loaderSrc === undefined ? {} : { loaderSrc }),
      }),
      target = outputPathFor(outDir, route.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html);
    written.push(relative(root, target));
  }
  const { endpoints, notes } = await writeApiEndpoints({
    outDir,
    root,
    serverModule,
    skipped,
    written,
  });
  const publicAbs = join(root, config.publicDir);
  if (existsSync(publicAbs)) {
    const publicFiles = await scanFiles(publicAbs);
    await cp(publicAbs, outDir, { recursive: true });
    for (const file of publicFiles) {
      written.push(relative(root, join(outDir, file)));
    }
  }
  await writeCloudflareOutput({
    apis: manifest.routes.filter((r) => r.kind === "api").map((r) => r.pattern),
    config,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
    root,
    workDir,
  });
  const sortedWritten = written.toSorted();
  return { endpoints, notes, outDir, skipped, written: sortedWritten };
}

async function writeApiEndpoints(args: {
  serverModule: ServerEntryModule;
  outDir: string;
  root: string;
  written: string[];
  skipped: string[];
}): Promise<{ endpoints: BuildResult["endpoints"]; notes: string[] }> {
  const endpoints: BuildResult["endpoints"] = [];
  const notes: string[] = [];
  for (const execution of await args.serverModule.buildApiEndpoints()) {
    if (execution.skipped) {
      args.skipped.push(execution.pattern);
    } else {
      notes.push(...execution.notes);
      for (const endpoint of execution.endpoints) {
        const target = join(args.outDir, endpoint.path.slice(1));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, endpoint.body);
        args.written.push(relative(args.root, target));
        endpoints.push({
          contentType: endpoint.contentType,
          file: relative(args.root, target),
          path: endpoint.path,
        });
      }
    }
  }
  return { endpoints: endpoints.toSorted((a, b) => a.path.localeCompare(b.path)), notes };
}

function outputPathFor(outDir: string, path: string): string {
  if (path === "/404") {
    return join(outDir, "404.html");
  }
  if (path === "/") {
    return join(outDir, "index.html");
  }
  return join(outDir, path.slice(1), "index.html");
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
  await writeFile(loaderEntry, loaderEntrySource(args.frameworkClient));
  // Loader と island は1回の lib ビルドで作る。アプリ形式のビルドは
  // Entry の export を落としてしまうため（island モジュールは default
  // Export が本体）、lib 形式で export を残す。1回にまとめるのは、
  // Preact を共有チャンクに1つだけ置くためでもある：loader と island
  // で preact の実体が分かれると、@preact/signals のフックが描画側の
  // 状態に繋がらず、ハイドレーションが壊れる。
  const assetsDir = join(args.outDir, "assets"),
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
          output: { entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js" },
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
