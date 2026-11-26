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
import { type KamskiConfig, resolveConfig } from "./config.ts";
import { islandNameFromFile } from "./island.ts";
import { buildRouteManifest } from "./manifest.ts";
import { type RenderedPage, renderDocument } from "./render.ts";

export interface BuildResult {
  written: string[];
  skipped: string[];
  outDir: string;
}

interface RenderedRoute {
  path: string;
  title: string;
  page: RenderedPage;
}

interface ServerEntryModule {
  renderAll(
    config: KamskiConfig,
  ): Promise<
    ({ path: string; title: string; page: RenderedPage } | { path: string; skipped: true })[]
  >;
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

export function serverEntrySource(args: {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  pages: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkIndex: string;
}): string {
  const lines: string[] = [
    "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。",
    'import { h } from "preact";',
    "import {",
    "  expandStaticPaths,",
    "  renderPage,",
    "  type ExpandedPath,",
    "  type IslandInfo,",
    "  type KamskiConfig,",
    "  type RenderedPage,",
    "  type RouteModule,",
    `} from ${JSON.stringify(args.frameworkIndex)};`,
  ];
  if (args.appFile !== null) {
    lines.push(
      `import AppShell from ${JSON.stringify(join(args.root, args.routesDir, args.appFile))};`,
    );
  }
  const modules: { key: string; file: string }[] = args.pages.map((page) => ({
    key: page.pattern,
    file: page.file,
  }));
  if (args.notfoundFile !== null) {
    modules.push({ key: "/404", file: args.notfoundFile });
  }
  for (const [i, mod] of modules.entries()) {
    lines.push(
      `import * as mod${i} from ${JSON.stringify(join(args.root, args.routesDir, mod.file))};`,
    );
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
    lines.push(`  ${JSON.stringify(mod.key)}: mod${i} as unknown as RouteModule,`);
  }
  lines.push(
    "};",
    "export async function renderAll(",
    "  config: KamskiConfig,",
    "): Promise<",
    "  ({ path: string; title: string; page: RenderedPage } | { path: string; skipped: true })[]",
    "> {",
    "  const results: (",
    "    | { path: string; title: string; page: RenderedPage }",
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
    "      const vnode = h(mod.default, { ...props, params });",
    args.appFile === null
      ? "      const content = vnode;"
      : "      const content = h(AppShell, null, vnode);",
    "      results.push({ path, title: mod.title ?? config.title, page: renderPage(content, { islandInfo }) });",
    "    }",
    "  }",
    "  return results;",
    "}",
    "",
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
      appFile: manifest.appFile,
      frameworkIndex: framework.index,
      islandFiles,
      islandsAbsDir: islandsAbs,
      notfoundFile: manifest.notfoundFile,
      pages,
      root,
      routesDir: config.routesDir,
    }),
  );

  const alias = [
    { find: "kamski/client", replacement: framework.client },
    { find: /^kamski$/u, replacement: framework.index },
  ];
  await viteBuild({
    build: { emptyOutDir: true, outDir: join(workDir, "server"), ssr: serverEntry },
    configFile: false,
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
        ...(loaderSrc === undefined ? {} : { loaderSrc }),
      }),
      target = outputPathFor(outDir, route.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html);
    written.push(relative(root, target));
  }
  if (loaderSrc !== undefined) {
    written.push(relative(root, join(outDir, "assets", "client.js")));
  }
  const publicAbs = join(root, config.publicDir);
  if (existsSync(publicAbs)) {
    const publicFiles = await scanFiles(publicAbs);
    await cp(publicAbs, outDir, { recursive: true });
    for (const file of publicFiles) {
      written.push(relative(root, join(outDir, file)));
    }
  }
  const sortedWritten = written.toSorted();
  return { outDir, skipped, written: sortedWritten };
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
      islandInputs[name] = entry;
    }
  }
  const islandsOutDir = join(args.outDir, "assets", "islands");
  const islandBuild = (await viteBuild({
    root: args.root,
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
    resolve: { alias: args.alias },
    build: {
      outDir: islandsOutDir,
      emptyOutDir: true,
      rolldownOptions: {
        input: islandInputs,
        output: { entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js" },
      },
    },
  })) as ViteBuildOutput;
  for (const item of islandBuild.output) {
    args.written.push(relative(args.root, join(islandsOutDir, item.fileName)));
  }

  // 小さな loader 本体（ペイロードを読み、モジュールを個別に読み込む）。
  const loaderEntry = join(args.workDir, "entry-client.tsx");
  await writeFile(loaderEntry, loaderEntrySource(args.frameworkClient));
  await viteBuild({
    root: args.root,
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
    resolve: { alias: args.alias },
    build: {
      outDir: join(args.outDir, "assets"),
      emptyOutDir: false,
      rolldownOptions: {
        input: loaderEntry,
        output: { entryFileNames: "client.js" },
      },
    },
  });
  return "/assets/client.js";
}
