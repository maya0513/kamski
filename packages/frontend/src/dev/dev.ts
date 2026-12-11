import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import prefresh from "@prefresh/vite";
import { createServer as createViteServer, type ViteDevServer } from "vite-plus";
import { loadAppConfig } from "../build/prepare-build.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import { resolveConfig } from "../config.ts";
import { prepareWorkDir, restoreCloudflareState } from "../server/cloudflare-files.ts";
import { buildPass } from "./dev-build.ts";
import type { DevContext, DevServer, StartDevServerOptions } from "./dev-context.ts";
import { createRequestHandler } from "./dev-http.ts";
import { createDevTestState, registerDevTestState, type DevTestState } from "./dev-test-state.ts";
import { isIslandOnlyChange, snapshotSources, snapshotsEqual } from "./dev-watch.ts";

export type {
  DevContext,
  DevServer,
  DevState,
  ServerHandle,
  StartDevServerOptions,
} from "./dev-context.ts";

const POLL_MS = 300;

function createReloader(
  ctx: DevContext,
  initial: Map<string, string>,
  state: DevTestState,
): { poll(): Promise<void> } {
  let snapshot: Map<string, string> = initial,
    building = false,
    dirty = false,
    dirtyNotify = false,
    polling = false;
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
  return {
    async poll(): Promise<void> {
      if (polling) {
        state.pollSkips += 1;
        return;
      }
      polling = true;
      let notify: boolean | null = null;
      try {
        const next = await snapshotSources(ctx);
        const changed = !snapshotsEqual(snapshot, next);
        const islandOnly =
          changed &&
          isIslandOnlyChange(snapshot, next, `${join(ctx.root, ctx.config.islandsDir)}/`);
        snapshot = next;
        if (changed) {
          notify = !islandOnly;
        }
      } catch (error) {
        state.pollFailures += 1;
        throw error;
      } finally {
        polling = false;
        state.polls += 1;
      }
      if (notify !== null) {
        await runBuilds(notify);
      }
    },
  };
}

interface StartListeningArgs {
  ctx: DevContext;
  framework: ReturnType<typeof frameworkEntries>;
  http: Server;
  options?: StartDevServerOptions | undefined;
  root: string;
  testState: DevTestState;
}

async function startListening(
  args: StartListeningArgs,
): Promise<{ port: number; timer: ReturnType<typeof setInterval> }> {
  const { ctx, framework, http, options, root, testState } = args;
  let vite: ViteDevServer | null = null;
  try {
    vite = await createViteServer({
      appType: "custom",
      configFile: false,
      logLevel: "warn",
      oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
      plugins: [await prefresh()],
      publicDir: false,
      resolve: { alias: frameworkAlias(framework, null) },
      root,
      server: {
        ws: { server: http },
        middlewareMode: true,
        watch: { ignored: ["**/.kamski/**"], interval: POLL_MS, usePolling: true },
      },
    });
    ctx.vite = vite;
    await new Promise<void>((resolvePromise, rejectPromise) => {
      http.once("error", rejectPromise);
      http.listen(options?.port ?? 5173, "127.0.0.1", resolvePromise);
    });
    const { port } = http.address() as AddressInfo,
      reloader = createReloader(ctx, await snapshotSources(ctx), testState),
      timer = setInterval(() => {
        reloader.poll().catch((error: unknown) => {
          console.error("kamski dev: source polling failed", error);
        });
      }, POLL_MS);
    timer.unref();
    return { port, timer };
  } catch (error) {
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
  const testState = createDevTestState();
  const { port, timer } = await startListening({
    ctx,
    framework,
    http,
    options,
    root,
    testState,
  });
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
