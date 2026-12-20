import { stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, relative, resolve } from "node:path";
import prefresh from "@prefresh/vite";
import { createLogger, createServer as createViteServer, type ViteDevServer } from "vite";
import { pageCacheGenerationId } from "../build/page-cache-source.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import { baseViteOptions } from "../build/server-bundle.ts";
import { generatedImportsPlugin } from "../build/generated-imports.ts";
import { posixPath } from "../build/posix-path.ts";
import { resolveConfig } from "@kamski-js/frontend/internal/build";
import { prepareWorkDir, restoreCloudflareState } from "../server/cloudflare-files.ts";
import { refreshFallbackPlugin } from "./dev-refresh.ts";
import { loadVitePlugins, vitePluginDeclarationKey } from "../build/vite-plugins.ts";
import { handleDevUpgrade } from "./dev-upgrade.ts";
import { buildPass } from "./dev-build.ts";
import type { DevContext, DevServer, StartDevServerOptions } from "./dev-context.ts";
import { createRequestHandler } from "./dev-http.ts";
import {
  snapshotSources,
  validateConventionDirs,
  watchChangeKind,
  type WatchChangeKind,
} from "./dev-watch.ts";

export type {
  DevContext,
  DevServer,
  DevServerStats,
  DevState,
  ServerHandle,
  StartDevServerOptions,
} from "./dev-context.ts";

const DEBOUNCE_MS = 75;

interface Reloader {
  schedule(event: string, file: string): void;
  noteWatchError(error: unknown): void;
  resync(): Promise<void>;
  dispose(): void;
}

interface PendingEntry {
  events: Set<string>;
  kind: WatchChangeKind;
  changeKind: WatchChangeKind;
}

function createReloader(
  ctx: DevContext,
  initial: Map<string, string>,
  state: DevContext["stats"],
): Reloader {
  const stamps = initial;
  let building = false,
    dirty = false,
    dirtyNotify = false,
    disposed = false,
    pending = new Map<string, PendingEntry>(),
    timer: ReturnType<typeof setTimeout> | null = null,
    classifying: Promise<void> = Promise.resolve();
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
      dirtyNotify = false;
      await runBuilds(queuedNotify);
    }
  };
  const classifyBatch = async (batch: Map<string, PendingEntry>): Promise<boolean | null> => {
    state.watchBatches += 1;
    await validateConventionDirs(ctx);
    const entries = [...batch],
      kinds = await Promise.all(
        entries.map(async ([file, entry]): Promise<WatchChangeKind | null> => {
          const { events } = entry;
          let { kind } = entry;
          const replaced =
            stamps.has(file) && events.has("unlink") && (events.has("add") || events.has("change"));
          if (replaced) {
            kind = entry.changeKind;
          }
          if (events.size === 1 && (events.has("unlink") || events.has("unlinkDir"))) {
            stamps.delete(file);
            return kind;
          }
          const info = await stat(file).catch(() => null);
          if (info === null) {
            return stamps.delete(file) ? kind : null;
          }
          const stamp = `${info.mtimeMs}:${info.size}`;
          if (stamps.get(file) === stamp) {
            return null;
          }
          stamps.set(file, stamp);
          return kind;
        }),
      );
    let notify: boolean | null = null;
    for (const [index, kind] of kinds.entries()) {
      if (kind !== null) {
        notify = notify === true || kind === "structural";
        const [file] = entries[index] as [string, PendingEntry];
        ctx.changedFiles.push(posixPath(relative(ctx.root, file)));
      }
    }
    return notify;
  };
  const flush = (): void => {
    timer = null;
    const batch = pending;
    pending = new Map();
    classifying = classifying
      .then(async () => {
        if (disposed) {
          return;
        }
        const notify = await classifyBatch(batch);
        if (notify !== null) {
          runBuilds(notify).catch((error: unknown) => {
            state.watchFailures += 1;
            console.error("kamski dev: source watching failed", error);
          });
        }
      })
      .catch((error: unknown) => {
        state.watchFailures += 1;
        console.error("kamski dev: source watching failed", error);
      });
  };
  const schedule = (event: string, file: string): void => {
    const eventKind = watchChangeKind(ctx, event, file);
    if (disposed || eventKind === null) {
      return;
    }
    const entry = pending.get(file) ?? {
      changeKind: watchChangeKind(ctx, "change", file) as WatchChangeKind,
      events: new Set<string>(),
      kind: eventKind,
    };
    entry.events.add(event);
    if (eventKind === "structural") {
      entry.kind = "structural";
    }
    pending.set(file, entry);
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, DEBOUNCE_MS);
    timer.unref();
  };
  return {
    dispose(): void {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = new Map();
    },
    noteWatchError(error: unknown): void {
      state.watchFailures += 1;
      console.error("kamski dev: source watching failed", error);
    },
    async resync(): Promise<void> {
      const current = await snapshotSources(ctx);
      for (const [file, stamp] of current) {
        if (stamps.get(file) !== stamp) {
          schedule(stamps.has(file) ? "change" : "add", file);
        }
      }
      for (const file of stamps.keys()) {
        if (!current.has(file)) {
          schedule("unlink", file);
        }
      }
    },
    schedule,
  };
}

interface StartListeningArgs {
  ctx: DevContext;
  framework: ReturnType<typeof frameworkEntries>;
  http: Server;
  options?: StartDevServerOptions | undefined;
  root: string;
  stats: DevContext["stats"];
}

async function waitForWatcher(
  vite: ViteDevServer,
  root: string,
  attemptsLeft = 200,
): Promise<void> {
  if (vite.watcher.getWatched()[root] !== undefined || attemptsLeft === 0) {
    return;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  await waitForWatcher(vite, root, attemptsLeft - 1);
}

async function startListening(
  args: StartListeningArgs,
): Promise<{ port: number; reloader: Reloader }> {
  const { ctx, framework, http, options, root, stats } = args;
  let vite: ViteDevServer | null = null;
  let reloader: Reloader | null = null;
  try {
    const logger = createLogger("warn");
    const warn = logger.warn.bind(logger);
    logger.warn = (message, warnOptions): void => {
      if (!message.includes("dynamic import cannot be analyzed")) {
        warn(message, warnOptions);
      }
    };
    const alias = frameworkAlias(framework, null);
    ctx.vitePluginKey = vitePluginDeclarationKey(ctx.config);
    vite = await createViteServer({
      ...baseViteOptions(root, alias),
      appType: "custom",
      customLogger: logger,
      envPrefix: [],
      plugins: [
        generatedImportsPlugin(root, false),
        refreshFallbackPlugin(),
        await prefresh(),
        ...(await loadVitePlugins({
          alias,
          config: ctx.config,
          root,
          workDir: ctx.workDir,
        })),
      ],
      server: {
        ws: { server: http },
        middlewareMode: true,
        watch: { ignored: ["**/.kamski/**", "**/node_modules/**", "**/coverage/**"] },
      },
    });
    ctx.vite = vite;
    const resync = (): void => {
      reloader?.resync().catch((error: unknown) => {
        reloader?.noteWatchError(error);
      });
    };
    vite.watcher.on("all", (event: string, file: string) => {
      reloader?.schedule(event, file);
    });
    vite.watcher.on("error", (error: unknown) => {
      reloader?.noteWatchError(error);
    });
    vite.watcher.on("ready", () => {
      resync();
    });
    reloader = createReloader(ctx, await snapshotSources(ctx), stats);
    await waitForWatcher(vite, root);
    resync();
    for (const delay of [250, 1000, 3000]) {
      setTimeout(resync, delay).unref();
    }
    await new Promise<void>((resolvePromise, rejectPromise) => {
      http.once("error", rejectPromise);
      http.listen(options?.port ?? 5173, "127.0.0.1", resolvePromise);
    });
    const { port } = http.address() as AddressInfo;
    return { port, reloader };
  } catch (error) {
    reloader?.dispose();
    if (vite !== null) {
      try {
        await vite.close();
      } catch {
        ctx.vite = null;
      }
    }
    await new Promise<void>((resolvePromise) => {
      http.close(() => {
        resolvePromise();
      });
      http.closeIdleConnections();
    });
    throw error;
  }
}

export async function startDevServer(
  rootInput: string,
  options?: StartDevServerOptions,
): Promise<DevServer> {
  process.env.NODE_ENV ??= "development";
  const root = resolve(rootInput),
    workDir = join(root, ".kamski");
  const cloudflareStash = await prepareWorkDir(workDir);
  await restoreCloudflareState(workDir, cloudflareStash);
  const ctx: DevContext = {
    assetsDir: join(workDir, "internal", "dev-assets"),
    bundleFile: join(workDir, "internal", "server", "entry-server.js"),
    clients: new Set(),
    config: resolveConfig(),
    pageCacheGeneration: pageCacheGenerationId(),
    root,
    stamp: 0,
    status: { error: "not built yet" },
    vite: null,
    workDir,
    workersVariants: 0,
    changedFiles: [],
    contentDirs: [],
    preparePlugins: [],
    preparePrimed: false,
    stats: {
      broadcasts: 0,
      building: false,
      builds: 0,
      dirty: false,
      watchBatches: 0,
      watchFailures: 0,
    },
  };
  await buildPass(ctx);
  if (ctx.workersVariants > 0) {
    console.log(
      `kamski dev: ${ctx.workersVariants} workers variant(s) found; dev always uses the default module graph, so variants take effect only in the Workers build`,
    );
  }
  const http: Server = createServer(createRequestHandler(ctx));
  http.on("upgrade", (req, socket, head) => {
    handleDevUpgrade({ ctx, head, req, socket }).catch(console.error);
  });
  const framework = frameworkEntries();
  const { port, reloader } = await startListening({
    ctx,
    framework,
    http,
    options,
    root,
    stats: ctx.stats,
  });
  let shuttingDown = false;
  const close = async (): Promise<void> => {
      shuttingDown = true;
      reloader.dispose();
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
    server: DevServer = {
      close,
      port,
      get shuttingDown(): boolean {
        return shuttingDown;
      },
      shutdown: close,
      stats: ctx.stats,
    };
  return server;
}
