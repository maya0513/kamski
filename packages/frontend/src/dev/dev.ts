/**
 * Dev サーバ：生成エントリ・描画経路はビルド／ランタイムと共有し、
 * リクエストごとに描画する。エンドポイントと prerender = false の
 * ページ（load を含む）もランタイムと同じ統合ハンドラの規則で
 * 配信する（SSG プレビュー専用の semantics は持たない）。変更の
 * 検出はポーリングで行い、検出したら通常のビルド（生成エントリ→
 * Vite ビルド→バンドルの読み直し）を再実行する。Vite の dev サーバ
 * や rollup の watch に任せなかったのは、VM やコンテナで inotify が
 * 枯渇・不発になる環境では変更を取りこぼすことを実測したためで、
 * 小規模なアプリではポーリングと再ビルドのコストは無視できる。
 * リクエストへの応答は dev-http.ts。
 *
 * HMR（v0.6）：island のクライアントモジュールは、組み込みの Vite
 * dev サーバ（middleware モード、監視はポーリング）が prefresh 付きで
 * 配信し、コンポーネントの編集はフルリロードなしに反映される。
 * island の中身だけの変更では SSE の再読み込み通知は送らず、SSR 用の
 * バンドルだけを静かに作り直す。ルートや設定などの構造的な変更は
 * 従来通り再ビルド＋フルリロードであり、HMR が適用できない場合の
 * 安全網として残る。
 */
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import prefresh from "@prefresh/vite";
import {
  build as viteBuild,
  createServer as createViteServer,
  type ViteDevServer,
} from "vite-plus";
import {
  frameworkEntries,
  loadAppConfig,
  scanFiles,
  type ServerEntryModule,
} from "../build/build.ts";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { type KamskiConfig, resolveConfig } from "../config.ts";
import { createRequestHandler } from "./dev-http.ts";
import { generateClientModuleEarly } from "../build/build-helpers.ts";
import { generateImages } from "../build/image-generation.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "../build/server-entry.ts";
import { islandNameFromFile } from "../render/island.ts";
import { buildRouteManifest } from "../routing/manifest.ts";
import { isIslandOnlyChange, snapshotSources, snapshotsEqual } from "./dev-watch.ts";
import { createRouter, type Router } from "../routing/router.ts";

const POLL_MS = 300;

export interface DevServer {
  port: number;
  close(): Promise<void>;
}

export interface DevState {
  config: KamskiConfig;
  module: ServerEntryModule;
  pages: Router<string>;
  hasNotfound: boolean;
  hasError: boolean;
  /** フィードの出力（パス → XML）。再ビルドのたびに items を実行して作り直す。 */
  feeds: ReadonlyMap<string, string>;
}

export interface DevContext {
  root: string;
  workDir: string;
  assetsDir: string;
  bundleFile: string;
  config: KamskiConfig;
  /** 直近のビルドの成否。失敗時は最後に成功した状態では配信しない。 */
  status: { state: DevState } | { error: string };
  stamp: number;
  clients: Set<ServerResponse>;
  /**
   * 組み込み Vite dev サーバ。island モジュールの HMR 配信を担う。
   * 起動の順序上、http サーバを作るまでは null で、listen の前に
   * 必ず代入される（dev-http.ts は代入後にだけ呼ばれる）。
   */
  vite: ViteDevServer | null;
}

function sharedViteOptions(
  root: string,
  alias: { find: string | RegExp; replacement: string }[],
): Record<string, unknown> {
  return {
    configFile: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    publicDir: false,
    resolve: { alias },
    root,
  };
}

async function scanFeedFiles(root: string, config: KamskiConfig): Promise<string[]> {
  const files = await scanFiles(join(root, config.feedsDir));
  return files.filter((file) => file.endsWith(".ts"));
}

async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  try {
    const config = await loadAppConfig(ctx.root);
    ctx.config = config;
    const routesAbs = join(ctx.root, config.routesDir),
      islandsAbs = join(ctx.root, config.islandsDir),
      manifest = buildRouteManifest(await scanFiles(routesAbs)),
      backendInputs = await collectBackendInputs(ctx.root, config),
      feedsFiles = await scanFeedFiles(ctx.root, config),
      allIslandFiles = await scanFiles(islandsAbs),
      islandFiles = allIslandFiles.filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
    const seen = new Set<string>();
    for (const file of islandFiles) {
      const name = islandNameFromFile(file);
      if (seen.has(name)) {
        throw new Error(`duplicate island name "${name}" (from ${file})`);
      }
      seen.add(name);
    }
    const framework = frameworkEntries(),
      serverEntry = join(ctx.workDir, "entry-server.tsx");
    // 画像は生成エントリのバンドルより前に生成する（build.ts と同じ事情）。
    await generateImages({
      config,
      frameworkInternal: framework.internal,
      manifestFile: join(ctx.workDir, "images.ts"),
      root: ctx.root,
      stagingDir: ctx.workDir,
    });
    await writeFile(
      serverEntry,
      serverEntrySource({
        appFile: manifest.appFile,
        backendRouteTable: backendInputs.backend?.routeTable ?? null,
        backendDispatch: backendInputs.backend?.dispatch ?? null,
        backendIndex: backendInputs.backend?.index ?? null,
        endpointsAbsDir: backendInputs.endpointsAbsDir,
        endpointsFiles: backendInputs.endpointsFiles,
        errorFile: manifest.errorFile,
        feedsAbsDir: join(ctx.root, config.feedsDir),
        feedsFiles,
        frameworkInternal: framework.internal,
        imagesManifestFile: join(ctx.workDir, "images.ts"),
        islandFiles,
        islandsAbsDir: islandsAbs,
        layouts: manifest.layouts,
        middlewareFile: manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
        notfoundFile: manifest.notfoundFile,
        openapi: null,
        pages: manifest.routes,
        root: ctx.root,
        routesDir: config.routesDir,
        serverFile: backendInputs.serverFile,
      }),
    );
    await writeFile(
      join(ctx.workDir, "types.d.ts"),
      routeTypesSource({
        pages: manifest.routes,
      }),
    );
    const expectedEntries = new Set(
        islandFiles.map((file) => `entry-island-${islandNameFromFile(file)}.tsx`),
      ),
      workDirFiles = await readdir(ctx.workDir);
    await Promise.all(
      workDirFiles
        .filter((file) => file.startsWith("entry-island-") && !expectedEntries.has(file))
        .map(async (file) => {
          await rm(join(ctx.workDir, file));
        }),
    );
    const loaderEntry = join(ctx.workDir, "entry-client.tsx");
    await writeFile(
      loaderEntry,
      loaderEntrySource(framework.client, { navigation: config.clientNavigation === true }),
    );
    const islandInputs: Record<string, string> = {};
    await Promise.all(
      islandFiles.map(async (file) => {
        const name = islandNameFromFile(file),
          entry = join(ctx.workDir, `entry-island-${name}.tsx`);
        await writeFile(entry, islandEntrySource(join(islandsAbs, file)));
        islandInputs[`islands/${name}`] = entry;
      }),
    );
    const alias: { find: string | RegExp; replacement: string }[] = [
      { find: "@kamski-js/frontend/client", replacement: framework.client },
      { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
    ];
    if (backendInputs.backend !== null) {
      alias.push({ find: /^@kamski-js\/backend$/u, replacement: backendInputs.backend.index });
    }
    // 型付きクライアントはサーバエントリのバンドルより前に生成する
    // （build.ts と同じ事情：island が .kamski/client.ts を import する）。
    await generateClientModuleEarly({
      buildBundle: async (entry, outDir) => {
        await viteBuild({
          ...sharedViteOptions(ctx.root, alias),
          build: { emptyOutDir: true, outDir, ssr: entry },
          ssr: { external: ["@preact/signals", "@preact/signals-core"] },
        });
      },
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      workDir: ctx.workDir,
    });
    await viteBuild({
      ...sharedViteOptions(ctx.root, alias),
      build: { emptyOutDir: true, outDir: join(ctx.workDir, "server"), ssr: serverEntry },
      // サーバビルドの外部化は build.ts と同じ（@preact/signals を取り込まない）。
      ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    });
    ctx.stamp += 1;
    const mod = (await import(
      `${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`
    )) as ServerEntryModule;
    const feedOutputs = await mod.renderFeeds();
    await viteBuild({
      ...sharedViteOptions(ctx.root, alias),
      build: {
        emptyOutDir: true,
        // 静的ビルドと同じく lib 形式で作る（entry の export を残し、
        // Preact を共有チャンクに1つだけ置くため。build.ts 参照）。
        lib: { entry: { client: loaderEntry, ...islandInputs }, formats: ["es"] },
        outDir: ctx.assetsDir,
        rolldownOptions: {
          output: { chunkFileNames: "shared-[hash].js", entryFileNames: "[name].js" },
        },
      },
    });
    const state: DevState = {
      config,
      feeds: new Map(feedOutputs.map((feed) => [feed.path, feed.xml])),
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      module: mod,
      pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
    };
    ctx.status = { state };
    if (notify) {
      broadcastReload(ctx);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.status = { error: message };
    console.error(`kamski dev: build failed: ${message}`);
  }
}

function broadcastReload(ctx: DevContext): void {
  for (const client of ctx.clients) {
    client.write("data: reload\n\n");
  }
}

function createReloader(ctx: DevContext, initial: Map<string, string>): { poll(): Promise<void> } {
  let snapshot: Map<string, string> | null = initial,
    building = false,
    dirty = false,
    dirtyNotify = true;
  const runBuilds = async (notify: boolean): Promise<void> => {
    if (building) {
      dirty = true;
      dirtyNotify ||= notify;
      return;
    }
    building = true;
    try {
      await buildPass(ctx, notify);
    } finally {
      building = false;
    }
    if (dirty) {
      dirty = false;
      const queuedNotify = dirtyNotify;
      dirtyNotify = true;
      await runBuilds(queuedNotify);
    }
  };
  return {
    async poll(): Promise<void> {
      const next = await snapshotSources(ctx);
      const changed = snapshot !== null && !snapshotsEqual(snapshot, next);
      const islandOnly =
        changed &&
        snapshot !== null &&
        isIslandOnlyChange(snapshot, next, `${join(ctx.root, ctx.config.islandsDir)}/`);
      snapshot = next;
      if (changed) {
        await runBuilds(!islandOnly);
      }
    },
  };
}

export async function startDevServer(
  rootInput: string,
  options?: { port?: number },
): Promise<DevServer> {
  const root = resolve(rootInput),
    workDir = join(root, ".kamski");
  await rm(workDir, { force: true, recursive: true });
  await mkdir(workDir, { recursive: true });
  const ctx: DevContext = {
    assetsDir: join(workDir, "dev-assets"),
    bundleFile: join(workDir, "server", "entry-server.js"),
    clients: new Set(),
    config: await loadAppConfig(root).catch(() => resolveConfig()),
    root,
    stamp: 0,
    status: { error: "not built yet" },
    vite: null,
    workDir,
  };
  await buildPass(ctx);
  const http: Server = createServer(createRequestHandler(ctx));
  const framework = frameworkEntries();
  ctx.vite = await createViteServer({
    appType: "custom",
    configFile: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    plugins: [await prefresh()],
    publicDir: false,
    resolve: {
      alias: [
        { find: "@kamski-js/frontend/client", replacement: framework.client },
        { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
      ],
    },
    root,
    server: {
      hmr: { server: http },
      middlewareMode: true,
      // Inotify が枯渇する環境でも変更を取りこぼさないよう、Vite 側の
      // 監視もポーリングにする（フレームワーク側のポーリングと同じ間隔）。
      // .kamski/ はフレームワークの生成物（生成エントリやバンドル）の
      // 置き場で、利用者のソースではない。監視に含めると、再ビルドが
      // 生成エントリを書き直すたびに Vite が「受け手のないモジュール
      // 変更」として full-reload を送り、island の HMR が毎回負ける。
      watch: { ignored: ["**/.kamski/**"], interval: POLL_MS, usePolling: true },
    },
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 5173, "127.0.0.1", resolvePromise);
  });
  // アドレスは listen を終えた TCP サーバでは AddressInfo で確定する。
  const address = http.address() as AddressInfo,
    { port } = address,
    reloader = createReloader(ctx, await snapshotSources(ctx)),
    timer = setInterval(() => {
      reloader.poll().catch((error: unknown) => {
        console.error("kamski dev: source polling failed", error);
      });
    }, POLL_MS);
  timer.unref();
  return {
    close: async (): Promise<void> => {
      clearInterval(timer);
      await (ctx.vite as ViteDevServer).close();
      for (const client of ctx.clients) {
        client.end();
      }
      ctx.clients.clear();
      await new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
        http.closeIdleConnections();
      });
    },
    port,
  };
}
