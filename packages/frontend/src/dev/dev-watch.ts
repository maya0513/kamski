import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { scanFiles } from "../build/build-helpers.ts";
import type { DevContext } from "./dev-context.ts";

export async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>(),
    dirs = [
      ctx.config.routesDir,
      ctx.config.islandsDir,
      ctx.config.endpointsDir,
      ctx.config.feedsDir,
      ctx.config.imagesDir,
    ],
    scanned = await Promise.all(
      dirs.map(async (dir) => {
        const files = await scanFiles(join(ctx.root, dir));
        return files.map((file) => join(ctx.root, dir, file));
      }),
    ),
    files = scanned.flat();
  const configFile = join(ctx.root, "kamski.config.ts");
  if (existsSync(configFile)) {
    files.push(configFile);
  }
  const serverFile = join(ctx.root, ctx.config.serverFile);
  if (existsSync(serverFile)) {
    files.push(serverFile);
  }
  await Promise.all(
    files.map(async (file) => {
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
