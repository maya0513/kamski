import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import preactRefresh from "@prefresh/vite";
import { drainAfterBestEffort, resolveConfig } from "@kamski-js/frontend/internal";
import { createServer as createViteServer, type Plugin } from "vite";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { appClientBoundary } from "../build/client-assets.ts";
import { clientBoundaryOptions, clientBoundaryPlugin } from "../build/client-boundary.ts";
import { PREACT_DEDUPE, frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import { generatedImportsPlugin } from "../build/generated-imports.ts";
import { loadAppConfig } from "../build/prepare-build.ts";
import { loadVitePlugins } from "../build/vite-plugins.ts";
import { prepareWorkDir, restoreCloudflareState } from "../server/cloudflare-files.ts";
import type { DevContext, DevStats } from "./dev-context.ts";
import { createRequestHandler } from "./dev-http.ts";
import { rewriteDevModuleImports } from "./dev-module-rewrite.ts";
import { refreshFallbackPlugin } from "./dev-refresh.ts";
import { handleDevUpgrade } from "./dev-upgrade.ts";
import { snapshotSources } from "./dev-watch.ts";
import { createWatcherState } from "./dev-watcher-state.ts";

export type { DevContext, DevState, DevStats } from "./dev-context.ts";

export interface DevServer {
  close(): Promise<void>;
  port: number;
  shuttingDown: boolean;
  stats: DevStats;
}

function rewritePlugin(ctx: DevContext): Plugin {
  return {
    apply: "serve",
    name: "kamski-dev-module-rewrite",
    transform(code: string, id: string): { code: string; map: null } | null {
      if (id.includes("node_modules") || !/\.(?:tsx|ts|jsx|js|mts|mjs)(?:\?|$)/u.test(id)) {
        return null;
      }
      const rewritten = rewriteDevModuleImports({
        code,
        islandsDir: ctx.config.islandsDir,
        root: ctx.root,
      });
      return rewritten === code ? null : { code: rewritten, map: null };
    },
  };
}

async function createDevContext(root: string, workDir: string): Promise<DevContext> {
  return {
    assetsDir: join(workDir, "internal", "dev-assets"),
    bundleFile: join(workDir, "internal", "server", "entry-server.js"),
    changedFiles: [],
    clientEnvKeys: [],
    clients: new Set(),
    envKeys: [],
    config: await loadAppConfig(root, "development").catch(() => resolveConfig({})),
    contentDirs: [],
    pageCacheGeneration: randomUUID(),
    preparePlugins: [],
    preparePrimed: false,
    root,
    stamp: 0,
    stats: {
      broadcasts: 0,
      builds: 0,
      building: false,
      dirty: false,
      watchBatches: 0,
      watchFailures: 0,
    },
    status: { error: "not built" },
    vite: null,
    workDir,
    workersVariants: 0,
  };
}

async function closeHttpServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise<void>((resolvePromise) => {
    let done = false;
    const finish = (): void => {
      if (!done) {
        done = true;
        resolvePromise();
      }
    };
    server.close(finish);
    setTimeout(finish, 2000);
  });
}

export function attachWatcher(
  ctx: DevContext,
  watcher: ReturnType<typeof createWatcherState>,
): void {
  const vite = ctx.vite as NonNullable<DevContext["vite"]>;
  vite.watcher.on("all", (event: string, file: string) => {
    if (!watcher.started || watcher.closed) {
      return;
    }
    watcher.pendingEvents.push({ event, file });
    watcher.schedule();
  });
  vite.watcher.on("error", () => {
    ctx.stats.watchFailures += 1;
  });
  vite.watcher.on("ready", () => {
    if (!watcher.started || watcher.closed) {
      return;
    }
    void (async (): Promise<void> => {
      try {
        const next = await snapshotSources(ctx);
        const changed = [...next.keys()].filter(
          (file) => !watcher.snapshot.has(file) || watcher.snapshot.get(file) !== next.get(file),
        );
        const removed = [...watcher.snapshot.keys()].filter((file) => !next.has(file));
        watcher.snapshot = next;
        if (changed.length === 0 && removed.length === 0) {
          return;
        }
        ctx.stats.watchBatches += 1;
        ctx.changedFiles.push(...changed, ...removed);
        watcher.queueBuild(true);
      } catch {
        ctx.stats.watchFailures += 1;
      }
    })();
  });
}

export async function startDevServer(
  root: string,
  options: { port?: number } = {},
): Promise<DevServer> {
  process.env.NODE_ENV ??= "development";
  const workDir = join(root, ".kamski");
  const ctx = await createDevContext(root, workDir);
  const watcher = createWatcherState(ctx);
  const server: Server = createServer(createRequestHandler(ctx));
  const closeHttp = async (): Promise<void> => closeHttpServer(server);
  try {
    const stash = await prepareWorkDir(workDir);
    await restoreCloudflareState(workDir, stash);
    const entries = frameworkEntries();
    const backendInputs = await collectBackendInputs(root, ctx.config);
    const alias = frameworkAlias(entries, backendInputs.backend);
    const vitePlugins = await loadVitePlugins({ alias, config: ctx.config, root, workDir }).catch(
      () => [] as Plugin[],
    );
    const boundary = clientBoundaryOptions(
      {
        ...appClientBoundary(root, ctx.config, backendInputs),
        clientEnvKeys: ctx.clientEnvKeys,
        envKeys: ctx.envKeys,
      },
      alias,
    );
    ctx.vite = await createViteServer({
      appType: "custom",
      configFile: false,
      oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
      logLevel: "warn",
      plugins: [
        clientBoundaryPlugin(boundary),
        generatedImportsPlugin(root, false),
        rewritePlugin(ctx),
        refreshFallbackPlugin(),
        await preactRefresh(),
        ...vitePlugins,
      ],
      publicDir: false,
      resolve: { alias, dedupe: PREACT_DEDUPE },
      root,
      optimizeDeps: { exclude: ["@prefresh/core", "@prefresh/utils"] },
      server: {
        fs: {
          allow: [
            root,
            ...(typeof entries.index === "string" ? [dirname(dirname(entries.index))] : []),
          ],
        },
        ws: { server },
        middlewareMode: true,
        watch: { ignored: ["**/.kamski/**", "**/node_modules/**"] },
      },
    });
    const { vite } = ctx;
    attachWatcher(ctx, watcher);
    watcher.snapshot = await snapshotSources(ctx);
    await watcher.runBuild();
    server.on("upgrade", (req, socket, head) => {
      void handleDevUpgrade({ ctx, head, req, socket });
    });
    await new Promise<void>((resolvePromise, rejectPromise) => {
      server.once("error", rejectPromise);
      server.listen(options.port ?? 5173, "127.0.0.1", resolvePromise);
    });
    watcher.started = true;
    const watched = vite.watcher.getWatched();
    if (Object.keys(watched).length === 0) {
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 10);
      });
    }
    const port = (server.address() as { port: number }).port;
    return {
      async close(): Promise<void> {
        watcher.closed = true;
        if (watcher.debounce !== null) {
          clearTimeout(watcher.debounce);
        }
        watcher.pendingEvents = [];
        watcher.queuedNotify = null;
        for (const client of ctx.clients) {
          client.end();
        }
        ctx.clients.clear();
        try {
          await Promise.race([
            (ctx.vite as NonNullable<DevContext["vite"]>).close(),
            new Promise<void>((resolvePromise) => {
              setTimeout(resolvePromise, 2000);
            }),
          ]);
        } catch {}
        await closeHttp();
        await drainAfterBestEffort(
          "state" in ctx.status
            ? (ctx.status.state.module.lifecycle?.drainTimeoutMs ?? 10_000)
            : 10_000,
        );
      },
      port,
      get shuttingDown(): boolean {
        return watcher.closed;
      },
      stats: ctx.stats,
    };
  } catch (error) {
    watcher.closed = true;
    clearTimeout(watcher.debounce as ReturnType<typeof setTimeout>);
    try {
      await ctx.vite?.close();
    } catch {}
    await closeHttp();
    throw error;
  }
}
