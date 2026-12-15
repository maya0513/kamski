import { join, resolve } from "node:path";
import { listen, type ListenOptions, type ServerHandle } from "@kamski-js/core/node";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { createRuntimeHandler } from "../routing/runtime.ts";
import { buildRuntimeApp } from "./built-app.ts";
import { createStaticResolver } from "./static-files.ts";

export type { ServerHandle } from "@kamski-js/core/node";
export { createFileObjectStore, type FileObjectStoreOptions } from "@kamski-js/core/node";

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
  const server = await listen(handler, {
    ...options,
    lifecycle: options?.lifecycle ?? runtimeApp.entry.lifecycle ?? undefined,
    trustedClientIpHeader: options?.trustedClientIpHeader ?? config.trustedClientIpHeader,
  });
  return server;
}
