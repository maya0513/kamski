import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { scanFilesSkipping } from "../build/build-helpers.ts";
import type { DevContext } from "./dev-context.ts";

const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".mjs",
  ".cts",
  ".cjs",
  ".json",
  ".md",
  ".css",
]);

const SKIPPED_DIR_NAMES: ReadonlySet<string> = new Set(["coverage", "node_modules"]);

async function scanWatched(ctx: DevContext, conventionDirs: readonly string[]): Promise<string[]> {
  const { config } = ctx;
  await Promise.all(
    conventionDirs.map(async (dir) => {
      const info = await stat(join(ctx.root, dir)).catch(() => null);
      if (info !== null && !info.isDirectory()) {
        throw new Error(`${dir} is not a directory: ${join(ctx.root, dir)}`);
      }
    }),
  );
  const scanned = await scanFilesSkipping(ctx.root, (relDir) => {
    const name = relDir.slice(relDir.lastIndexOf(sep) + 1);
    return (
      name.startsWith(".") ||
      SKIPPED_DIR_NAMES.has(name) ||
      relDir === config.outDir ||
      relDir === config.publicDir
    );
  });
  return scanned;
}

export async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const { config } = ctx,
    conventionDirs = [
      config.routesDir,
      config.islandsDir,
      config.endpointsDir,
      config.feedsDir,
      config.imagesDir,
    ],
    scanned = await scanWatched(ctx, conventionDirs),
    files = new Set(
      scanned
        .filter(
          (file) =>
            conventionDirs.some((dir) => file.startsWith(`${dir}/`)) ||
            SOURCE_EXTENSIONS.has(extname(file)),
        )
        .map((file) => join(ctx.root, file)),
    );
  const configFile = join(ctx.root, "kamski.config.ts");
  if (existsSync(configFile)) {
    files.add(configFile);
  }
  const serverFile = join(ctx.root, config.serverFile);
  if (existsSync(serverFile)) {
    files.add(serverFile);
  }
  const snapshot = new Map<string, string>();
  await Promise.all(
    [...files].map(async (file) => {
      const info = await stat(file).catch(() => null);
      if (info !== null) {
        snapshot.set(file, `${info.mtimeMs}:${info.size}`);
      }
    }),
  );
  return snapshot;
}

export function snapshotsEqual(a: Map<string, string>, b: Map<string, string>): boolean {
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

export function isIslandOnlyChange(
  before: Map<string, string>,
  after: Map<string, string>,
  islandsPrefix: string,
): boolean {
  if (before.size !== after.size) {
    return false;
  }
  let changed = false;
  for (const [key, value] of before) {
    if (after.get(key) !== value) {
      if (!key.startsWith(islandsPrefix)) {
        return false;
      }
      changed = true;
    }
  }
  return changed;
}
