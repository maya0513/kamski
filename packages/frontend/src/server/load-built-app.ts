import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readBuildManifest } from "./build-manifest.ts";
import { assertServerEntryModule, type ServerEntryModule } from "./server-entry-module.ts";
import type { KamskiConfig } from "../config.ts";
import type { StaticHeaderRule } from "../routing/security-headers.ts";

export interface LoadedBuiltApp {
  config: KamskiConfig;
  entry: ServerEntryModule;
  feedPaths: string[];
  pages: string[];
  hasError: boolean;
  hasNotfound: boolean;
  staticHeaderRules: StaticHeaderRule[];
  stylesheets: string[];
}

export async function loadBuiltApp(root: string): Promise<LoadedBuiltApp> {
  const manifest = await readBuildManifest(root),
    bundleFile = join(root, ".kamski", "internal", "server", "entry-server.js");
  if (!existsSync(bundleFile)) {
    throw new Error(
      `kamski: no usable build output in ${join(root, ".kamski")}: run \`kamski build\` first (internal/server/entry-server.js is missing)`,
    );
  }
  const entry = assertServerEntryModule(await import(pathToFileURL(bundleFile).href));
  return { ...manifest, entry };
}
