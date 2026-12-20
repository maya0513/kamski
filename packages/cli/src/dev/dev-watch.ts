import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { isSkippedScanDirectory, scanFilesSkipping } from "../build/build-helpers.ts";
import { posixPath } from "../build/posix-path.ts";
import { matchPrepareInput } from "@kamski-js/frontend/internal/build";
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
  ".yaml",
  ".yml",
  ".css",
]);

function conventionDirs(ctx: DevContext): string[] {
  const { config } = ctx;
  return [
    config.routesDir,
    config.islandsDir,
    config.endpointsDir,
    config.serverDir,
    config.feedsDir,
    config.imagesDir,
    ...(config.i18n === undefined ? [] : [config.i18n.messagesDir]),
    ...ctx.contentDirs,
  ];
}

export async function validateConventionDirs(ctx: DevContext): Promise<void> {
  await Promise.all(
    conventionDirs(ctx).map(async (dir) => {
      const info = await stat(join(ctx.root, dir)).catch(() => null);
      if (info !== null && !info.isDirectory()) {
        throw new Error(`${dir} is not a directory: ${join(ctx.root, dir)}`);
      }
    }),
  );
}

export async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const dirs = conventionDirs(ctx);
  await validateConventionDirs(ctx);
  const scanned = await scanFilesSkipping(ctx.root, (relDir) =>
      isSkippedScanDirectory(relDir, ctx.config),
    ),
    files = new Set(
      scanned
        .filter(
          (file) =>
            dirs.some((dir) => file.startsWith(`${dir}/`)) ||
            SOURCE_EXTENSIONS.has(extname(file)) ||
            isPrepareInput(ctx, file),
        )
        .map((file) => join(ctx.root, file)),
    );
  const configFile = join(ctx.root, "kamski.config.ts");
  if (existsSync(configFile)) {
    files.add(configFile);
  }
  const contentFile = join(ctx.root, ctx.config.contentFile);
  if (existsSync(contentFile)) {
    files.add(contentFile);
  }
  const serverFile = join(ctx.root, ctx.config.serverFile);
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

export type WatchChangeKind = "hmr" | "structural";

function isClientGraphFile(ctx: DevContext, rel: string, file: string): boolean {
  const { config } = ctx,
    base = rel.slice(rel.lastIndexOf("/") + 1),
    excludedDirs = [
      config.endpointsDir,
      config.feedsDir,
      config.imagesDir,
      ...(config.i18n === undefined ? [] : [config.i18n.messagesDir]),
      ...ctx.contentDirs,
    ];
  if (base.startsWith("_") || excludedDirs.some((dir) => rel.startsWith(`${dir}/`))) {
    return false;
  }
  const modules =
    ctx.vite?.moduleGraph.getModulesByFile(file) ??
    ctx.vite?.moduleGraph.getModulesByFile(posixPath(file));
  return modules !== undefined && modules.size > 0;
}

function isDeclarationChange(ctx: DevContext, rel: string): boolean {
  if (
    rel === "kamski.config.ts" ||
    rel === ctx.config.contentFile ||
    rel === ctx.config.serverFile
  ) {
    return true;
  }
  return (ctx.config.plugins ?? []).some((plugin) =>
    [plugin.build, plugin.prepare, plugin.server].some((ref) => ref?.module === `./${rel}`),
  );
}

function isPrepareInput(ctx: DevContext, rel: string): boolean {
  return ctx.preparePlugins.some((plugin) =>
    plugin.inputs.some((glob) => matchPrepareInput(glob, rel)),
  );
}

function isPrepareOutput(ctx: DevContext, rel: string): boolean {
  return ctx.preparePlugins.some((plugin) => plugin.outputs.includes(rel));
}

function prepareWatchKind(
  ctx: DevContext,
  event: string,
  rel: string,
): WatchChangeKind | null | undefined {
  if (isPrepareOutput(ctx, rel)) {
    return event === "unlink" ? "structural" : null;
  }
  return isPrepareInput(ctx, rel) ? "structural" : undefined;
}

export function watchChangeKind(
  ctx: DevContext,
  event: string,
  file: string,
): WatchChangeKind | null {
  const rel = posixPath(relative(ctx.root, file));
  if (rel === "" || rel.startsWith("../") || rel === "..") {
    return null;
  }
  const dirs = conventionDirs(ctx);
  if (dirs.includes(rel)) {
    return event === "addDir" ? null : "structural";
  }
  if (event === "addDir") {
    return null;
  }
  if (isDeclarationChange(ctx, rel)) {
    return "structural";
  }
  const prepareKind = prepareWatchKind(ctx, event, rel);
  if (prepareKind !== undefined) {
    return prepareKind;
  }
  const parts = rel.split("/");
  for (let depth = 1; depth < parts.length; depth += 1) {
    if (isSkippedScanDirectory(parts.slice(0, depth).join("/"), ctx.config)) {
      return null;
    }
  }
  if (event === "unlinkDir") {
    return dirs.some((dir) => rel.startsWith(`${dir}/`)) ? "structural" : null;
  }
  const inConventionDir = dirs.some((dir) => rel.startsWith(`${dir}/`));
  if (!inConventionDir && !SOURCE_EXTENSIONS.has(extname(rel))) {
    return null;
  }
  if (event === "change" && rel.startsWith(`${ctx.config.islandsDir}/`)) {
    return "hmr";
  }
  if (event === "change" && isClientGraphFile(ctx, rel, file)) {
    return "hmr";
  }
  return "structural";
}
