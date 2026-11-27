/**
 * Dev サーバ：SSG と同じ生成エントリ・同じ描画経路を使い、リクエスト
 * ごとに描画する。変更の検出はポーリングで行い、検出したら通常の
 * ビルド（生成エントリ→Vite ビルド→バンドルの読み直し）を再実行する。
 * Vite の dev サーバや rollup の watch に任せなかったのは、VM や
 * コンテナで inotify が枯渇・不発になる環境では変更を取りこぼす
 * ことを実測したためで、小規模な SSG アプリではポーリングと
 * 再ビルドのコストは無視できる。リクエストへの応答は dev-http.ts。
 */
import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build as viteBuild } from "vite-plus";
import { frameworkEntries, loadAppConfig, scanFiles, type ServerEntryModule } from "./build.ts";
import { type KamskiConfig, resolveConfig } from "./config.ts";
import { createRequestHandler } from "./dev-http.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "./entries.ts";
import { islandNameFromFile } from "./island.ts";
import { buildRouteManifest } from "./manifest.ts";
import { createRouter, type Router } from "./router.ts";

const POLL_MS = 300;

export interface DevServer {
  port: number;
  close(): Promise<void>;
}

export interface DevState {
  config: KamskiConfig;
  module: ServerEntryModule;
  pages: Router<string>;
  apis: Router<string>;
  hasNotfound: boolean;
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

async function buildPass(ctx: DevContext): Promise<void> {
  try {
    const config = await loadAppConfig(ctx.root);
    ctx.config = config;
    const routesAbs = join(ctx.root, config.routesDir),
      islandsAbs = join(ctx.root, config.islandsDir),
      manifest = buildRouteManifest(await scanFiles(routesAbs)),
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
    await writeFile(
      serverEntry,
      serverEntrySource({
        apiRoutes: manifest.routes.filter((r) => r.kind === "api"),
        appFile: manifest.appFile,
        frameworkIndex: framework.index,
        islandFiles,
        islandsAbsDir: islandsAbs,
        layouts: manifest.layouts,
        notfoundFile: manifest.notfoundFile,
        pages: manifest.routes.filter((r) => r.kind === "page"),
        root: ctx.root,
        routesDir: config.routesDir,
      }),
    );
    await writeFile(
      join(ctx.workDir, "types.d.ts"),
      routeTypesSource({
        apiRoutes: manifest.routes.filter((r) => r.kind === "api"),
        pages: manifest.routes.filter((r) => r.kind === "page"),
      }),
    );
    const loaderEntry = join(ctx.workDir, "entry-client.tsx");
    await writeFile(loaderEntry, loaderEntrySource(framework.client));
    const islandInputs: Record<string, string> = {};
    await Promise.all(
      islandFiles.map(async (file) => {
        const name = islandNameFromFile(file),
          entry = join(ctx.workDir, `entry-island-${name}.tsx`);
        await writeFile(entry, islandEntrySource(join(islandsAbs, file)));
        islandInputs[`islands/${name}`] = entry;
      }),
    );
    const alias = [
      { find: "kamski/client", replacement: framework.client },
      { find: /^kamski$/u, replacement: framework.index },
    ];
    await viteBuild({
      ...sharedViteOptions(ctx.root, alias),
      build: { emptyOutDir: true, outDir: join(ctx.workDir, "server"), ssr: serverEntry },
    });
    await viteBuild({
      ...sharedViteOptions(ctx.root, alias),
      build: {
        emptyOutDir: true,
        outDir: ctx.assetsDir,
        rolldownOptions: {
          input: { client: loaderEntry, ...islandInputs },
          output: { chunkFileNames: "shared-[hash].js", entryFileNames: "[name].js" },
        },
      },
    });
    ctx.stamp += 1;
    const mod = (await import(
      `${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`
    )) as ServerEntryModule;
    const state: DevState = {
      apis: createRouter(
        manifest.routes
          .filter((r) => r.kind === "api")
          .map((r) => ({ pattern: r.pattern, value: r.pattern })),
      ),
      config,
      hasNotfound: manifest.notfoundFile !== null,
      module: mod,
      pages: createRouter(
        manifest.routes
          .filter((r) => r.kind === "page")
          .map((r) => ({ pattern: r.pattern, value: r.pattern })),
      ),
    };
    ctx.status = { state };
    broadcastReload(ctx);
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

async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>(),
    dirs = [ctx.config.routesDir, ctx.config.islandsDir],
    scanned = await Promise.all(
      dirs.map(async (dir) => {
        const files = await scanFiles(join(ctx.root, dir));
        return files.map((file) => join(ctx.root, dir, file));
      }),
    ),
    files = scanned.flat();
  const configFile = join(ctx.root, "kamski.config.ts");
  if (existsSync(configFile)) {
    files.push(configFile);
  }
  await Promise.all(
    files.map(async (file) => {
      try {
        const info = await stat(file);
        snapshot.set(file, `${info.mtimeMs}:${info.size}`);
      } catch {
        // 走査と stat の間に消えたファイルは、次回のポーリングで差分になる。
      }
    }),
  );
  return snapshot;
}

function snapshotsEqual(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [key, value] of a) {
    if (b.get(key) !== value) {
      return false;
    }
  }
  return true;
}

function createReloader(ctx: DevContext, initial: Map<string, string>): { poll(): Promise<void> } {
  let snapshot: Map<string, string> | null = initial,
    building = false,
    dirty = false;
  const runBuilds = async (): Promise<void> => {
    if (building) {
      dirty = true;
      return;
    }
    building = true;
    try {
      await buildPass(ctx);
    } finally {
      building = false;
    }
    if (dirty) {
      dirty = false;
      await runBuilds();
    }
  };
  return {
    async poll(): Promise<void> {
      const next = await snapshotSources(ctx);
      const changed = snapshot !== null && !snapshotsEqual(snapshot, next);
      snapshot = next;
      if (changed) {
        await runBuilds();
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
    workDir,
  };
  await buildPass(ctx);
  const http: Server = createServer(createRequestHandler(ctx));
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
