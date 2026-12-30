import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { matchPrepareInput } from "@kamski-js/frontend/internal/build";
import { isSkippedScanDirectory } from "../build/build-helpers.ts";
import { declaredPluginModules } from "../build/plugin-outputs.ts";
import { toPosix } from "../build/shared.ts";
import type { DevContext } from "./dev-context.ts";

const SOURCE_EXTENSIONS =
  /\.(?:tsx|ts|jsx|js|mts|mjs|cts|cjs|css|json|md|svg|png|jpg|jpeg|webp|avif|gif|ya?ml)$/u;

function relPosix(ctx: DevContext, file: string): string {
  return toPosix(relative(ctx.root, file));
}

function prepareOutput(ctx: DevContext, rel: string): boolean {
  return ctx.preparePlugins.some((plugin) => plugin.outputs.includes(rel));
}

function prepareInput(ctx: DevContext, rel: string): boolean {
  return ctx.preparePlugins.some((plugin) =>
    plugin.inputs.some((input) => matchPrepareInput(input, rel)),
  );
}

function watchedRel(ctx: DevContext, rel: string): boolean {
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return false;
  }
  if (prepareInput(ctx, rel)) {
    return true;
  }
  if (
    rel === "kamski.config.ts" ||
    rel === "kamski.server.ts" ||
    rel === ctx.config.contentFile ||
    rel === ctx.config.markdownFile ||
    rel === ctx.config.markdownFile
  ) {
    return true;
  }
  const segments = rel.split("/");
  for (let index = 1; index < segments.length; index += 1) {
    if (isSkippedScanDirectory(segments.slice(0, index).join("/"), ctx.config)) {
      return false;
    }
  }
  if (segments[0] === "test" || segments[0]?.startsWith(".") === true) {
    return false;
  }
  if (ctx.contentDirs.some((dir) => rel === dir || rel.startsWith(`${dir}/`))) {
    return true;
  }
  return SOURCE_EXTENSIONS.test(rel);
}

export async function validateConventionDirs(ctx: DevContext): Promise<void> {
  for (const dir of [
    ctx.config.routesDir,
    ctx.config.islandsDir,
    ctx.config.endpointsDir,
    ctx.config.feedsDir,
    ctx.config.imagesDir,
  ]) {
    const absolute = join(ctx.root, dir);
    if (existsSync(absolute)) {
      const info = await stat(absolute);
      if (!info.isDirectory()) {
        throw new Error(`${dir} is not a directory: ${absolute}`);
      }
    }
  }
}

export async function snapshotSources(ctx: DevContext): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>();
  await validateConventionDirs(ctx);
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = join(dir, entry.name);
      const rel = relPosix(ctx, file);
      if (entry.isDirectory()) {
        if (!isSkippedScanDirectory(rel, ctx.config) && !entry.name.startsWith(".")) {
          await walk(file);
        }
      } else {
        if (!watchedRel(ctx, rel)) {
          continue;
        }
        try {
          const info = await stat(file);
          if (info.isFile()) {
            snapshot.set(file, `${info.size}:${info.mtimeMs}`);
          }
        } catch {}
      }
    }
  };
  await walk(ctx.root);
  return snapshot;
}

export function watchChangeKind(
  ctx: DevContext,
  event: string,
  file: string,
): "hmr" | "structural" | null {
  const rel = relPosix(ctx, file);
  if (prepareOutput(ctx, rel)) {
    return event === "unlink" ? "structural" : null;
  }
  if (event === "addDir") {
    return null;
  }
  if (event === "unlinkDir") {
    const convention = [
      ctx.config.routesDir,
      ctx.config.islandsDir,
      ctx.config.endpointsDir,
      ctx.config.feedsDir,
      ctx.config.imagesDir,
    ];
    return convention.some((dir) => rel === dir || rel.startsWith(`${dir}/`)) ||
      ctx.contentDirs.some((dir) => rel === dir || rel.startsWith(`${dir}/`))
      ? "structural"
      : null;
  }
  if (!watchedRel(ctx, rel) && rel !== ctx.config.routesDir) {
    return null;
  }
  if (event !== "change") {
    return "structural";
  }
  if (prepareInput(ctx, rel)) {
    return "structural";
  }
  const pluginPaths = declaredPluginModules(ctx.root, ctx.config).paths;
  if (pluginPaths.includes(toPosix(file))) {
    return "structural";
  }
  if (
    rel === "kamski.config.ts" ||
    rel === "kamski.server.ts" ||
    rel === ctx.config.contentFile ||
    rel === ctx.config.markdownFile ||
    rel.startsWith(`${ctx.config.endpointsDir}/`) ||
    rel.startsWith(`${ctx.config.feedsDir}/`) ||
    rel.startsWith(`${ctx.config.imagesDir}/`) ||
    ctx.contentDirs.some((dir) => rel.startsWith(`${dir}/`)) ||
    (ctx.config.i18n !== undefined && rel.startsWith(`${ctx.config.i18n.messagesDir}/`)) ||
    /(?:^|\/)_(?:app|layout|404|500|middleware)\.[^.]+$/u.test(rel)
  ) {
    return "structural";
  }
  if (rel.startsWith(`${ctx.config.islandsDir}/`)) {
    return "hmr";
  }
  const modules =
    ctx.vite?.moduleGraph.getModulesByFile(file) ??
    ctx.vite?.moduleGraph.getModulesByFile(toPosix(file));
  return modules !== undefined && modules.size > 0 ? "hmr" : "structural";
}
