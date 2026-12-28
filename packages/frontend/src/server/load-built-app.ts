import { access } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readBuildManifest, type BuildManifest } from "./build-manifest.ts";
import { assertServerEntryModule, type ServerEntryModule } from "./server-entry-module.ts";

export interface BuiltApp extends BuildManifest {
  entry: ServerEntryModule;
  root: string;
}

export async function loadBuiltApp(root: string): Promise<BuiltApp> {
  const manifest = await readBuildManifest(root),
    entryPath = join(root, ".kamski", "internal", "server", "entry-server.js");
  try {
    await access(entryPath);
  } catch {
    throw new Error(
      `the server bundle entry-server.js is missing at ${entryPath}: run the build first`,
    );
  }
  const mod: unknown = await import(pathToFileURL(entryPath).href);
  return { ...manifest, entry: assertServerEntryModule(mod), root };
}
