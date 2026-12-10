import { readdir, rm, writeFile } from "node:fs/promises";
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
  assertServerEntryModule,
  frameworkEntries,
  loadAppConfig,
  scanFiles,
  type ServerEntryModule,
} from "../build/build.ts";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { prepareWorkersVariants } from "../build/workers-variants.ts";
import { type KamskiConfig, resolveConfig } from "../config.ts";
import { createRequestHandler } from "./dev-http.ts";
import {
  createDevTestState,
  noteDevBroadcast,
  registerDevTestState,
  type DevTestState,
} from "./dev-test-state.ts";
import {
  assertIslandDefaultExports,
  assertUniqueIslandNames,
  generateClientModuleEarly,
} from "../build/build-helpers.ts";
import { pageCacheModuleSource } from "../build/page-cache-source.ts";
import { generateImages } from "../build/image-generation.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
  serverEntryTypesSource,
} from "../build/server-entry.ts";
import { prepareWorkDir, restoreCloudflareState } from "../server/cloudflare-files.ts";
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
  feeds: ReadonlyMap<string, string>;
}

export interface DevContext {
  root: string;
  workDir: string;
  assetsDir: string;
  bundleFile: string;
  config: KamskiConfig;
  status: { state: DevState } | { error: string };
  stamp: number;
  clients: Set<ServerResponse>;
  vite: ViteDevServer | null;
  workersVariants: number;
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

async function prepareVariantChecks(ctx: DevContext, config: KamskiConfig): Promise<void> {
  const pairs = await prepareWorkersVariants({ config, root: ctx.root, workDir: ctx.workDir });
  ctx.workersVariants = pairs.length;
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
    assertUniqueIslandNames(islandFiles);
    await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
    await prepareVariantChecks(ctx, config);
    const framework = frameworkEntries(),
      serverEntry = join(ctx.workDir, "entry-server.tsx");
    await writeFile(join(ctx.workDir, "page-cache.ts"), pageCacheModuleSource(framework.internal));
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
        dev: true,
      }),
    );
    await writeFile(join(ctx.workDir, "types.d.ts"), routeTypesSource({ pages: manifest.routes }));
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
      ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    });
    await writeFile(
      join(ctx.workDir, "server", "entry-server.d.ts"),
      serverEntryTypesSource(framework.internal),
    );
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    await mod.enumerateStaticPaths();
    const feedOutputs = await mod.renderFeeds();
    await viteBuild({
      ...sharedViteOptions(ctx.root, alias),
      build: {
        emptyOutDir: true,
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
  noteDevBroadcast(ctx);
  for (const client of ctx.clients) {
    client.write("data: reload\n\n");
  }
}

function createReloader(
  ctx: DevContext,
  initial: Map<string, string>,
  state: DevTestState,
): { poll(): Promise<void> } {
  let snapshot: Map<string, string> | null = initial,
    building = false,
    dirty = false,
    dirtyNotify = true;
  const runBuilds = async (notify: boolean): Promise<void> => {
    if (building) {
      dirty = true;
      state.dirty = true;
      dirtyNotify ||= notify;
      return;
    }
    building = true;
    state.building = true;
    try {
      await buildPass(ctx, notify);
    } finally {
      building = false;
      state.building = false;
    }
    if (dirty) {
      dirty = false;
      state.dirty = false;
      const queuedNotify = dirtyNotify;
      dirtyNotify = true;
      await runBuilds(queuedNotify);
    }
  };
  return {
    async poll(): Promise<void> {
      try {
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
      } catch (error) {
        state.pollFailures += 1;
        throw error;
      } finally {
        state.polls += 1;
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
  const cloudflareStash = await prepareWorkDir(workDir);
  await restoreCloudflareState(workDir, cloudflareStash);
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
    workersVariants: 0,
  };
  await buildPass(ctx);
  if (ctx.workersVariants > 0) {
    console.log(
      `kamski dev: ${ctx.workersVariants} workers variant(s) found; dev always uses the default module graph, so variants take effect only in the Workers build`,
    );
  }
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
      watch: { ignored: ["**/.kamski/**"], interval: POLL_MS, usePolling: true },
    },
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 5173, "127.0.0.1", resolvePromise);
  });
  const address = http.address() as AddressInfo,
    { port } = address,
    testState = createDevTestState(),
    reloader = createReloader(ctx, await snapshotSources(ctx), testState),
    timer = setInterval(() => {
      reloader.poll().catch((error: unknown) => {
        console.error("kamski dev: source polling failed", error);
      });
    }, POLL_MS);
  timer.unref();
  const server: DevServer = {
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
  registerDevTestState(server, ctx, testState);
  return server;
}
