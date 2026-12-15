import { join, resolve } from "node:path";
import { startJobSchedules } from "@kamski-js/core";
import { listen, type ListenOptions, type ServerHandle } from "@kamski-js/core/node";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { createRuntimeHandler } from "../routing/runtime.ts";
import { buildRuntimeApp } from "./built-app.ts";
import { createStaticResolver } from "./static-files.ts";

export { type ServerHandle } from "@kamski-js/core/node";

export type RuntimeServer = ServerHandle;

export type StartServerOptions = ListenOptions;

export async function startServer(
  rootInput: string,
  options?: StartServerOptions,
): Promise<ServerHandle> {
  const root = resolve(rootInput);
  const { config, runtimeApp } = await buildRuntimeApp(root),
    handler = createRuntimeHandler(
      runtimeApp,
      createStaticResolver(join(root, config.outDir), undefined, {
        csp: staticContentSecurityPolicy(config.csp),
        rules: runtimeApp.staticHeaderRules,
      }),
    );
  const jobs = runtimeApp.entry.jobs ?? null;
  if (jobs !== null && jobs.schedules.length > 0 && runtimeApp.entry.getCtx === undefined) {
    throw new Error("this server entry cannot provide the app ctx for scheduled jobs");
  }
  const server = await listen(handler, {
    ...options,
    onUpgrade: async (request, transport) => {
      if (runtimeApp.entry.executeSocket === undefined) {
        return false;
      }
      const accepted = await runtimeApp.entry.executeSocket(request, transport);
      return accepted;
    },
    lifecycle: options?.lifecycle ?? runtimeApp.entry.lifecycle ?? undefined,
    trustedClientIpHeader: options?.trustedClientIpHeader ?? config.trustedClientIpHeader,
  });
  if (jobs === null || jobs.schedules.length === 0) {
    return server;
  }
  const runner = startJobSchedules({
    ctx: async () => (await runtimeApp.entry.getCtx?.()) as never,
    jobs,
  });
  const shutdown = async (): Promise<void> => {
    runner.stop();
    await server.shutdown();
  };
  return {
    close: shutdown,
    port: server.port,
    shutdown,
    get shuttingDown(): boolean {
      return server.shuttingDown;
    },
  };
}
