import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import prefresh from "@prefresh/vite";
import { createLogger, createServer as createViteServer, type ViteDevServer } from "vite";
import { pageCacheGenerationId } from "../build/page-cache-source.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import { baseViteOptions } from "../build/server-bundle.ts";
import { generatedImportsPlugin } from "../build/generated-imports.ts";
import { resolveConfig } from "@kamski-js/frontend/internal/build";
import { prepareWorkDir, restoreCloudflareState } from "../server/cloudflare-files.ts";
import { refreshFallbackPlugin } from "./dev-refresh.ts";
import { loadVitePlugins, vitePluginDeclarationKey } from "../build/vite-plugins.ts";
import { handleDevUpgrade } from "./dev-upgrade.ts";
import { buildPass } from "./dev-build.ts";
import type { DevContext, DevServer, StartDevServerOptions } from "./dev-context.ts";
import { createRequestHandler } from "./dev-http.ts";
import { snapshotSources } from "./dev-watch.ts";
import { createReloader, type Reloader } from "./dev-reloader.ts";

export type {
  DevContext,
  DevServer,
  DevServerStats,
  DevState,
  ServerHandle,
  StartDevServerOptions,
} from "./dev-context.ts";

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
