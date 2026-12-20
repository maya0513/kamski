import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  islandNameFromFile,
  type KamskiConfig,
  type RenderAllItem,
  type RenderedRoute,
  type PageDeclarationSummary,
} from "@kamski-js/frontend/internal/build";
import { copyFileWithDirs, recordWritten, writeTrackedFile } from "@kamski-js/core/node";

export type {
  EndpointSummary,
  RenderAllItem,
  RenderedRoute,
} from "@kamski-js/frontend/internal/build";
import type { OpenApiOptions } from "@kamski-js/core";

export async function scanFiles(dir: string): Promise<string[]> {
  const files = await scanFilesSkipping(dir, () => false);
  return files;
}

export async function scanFilesSkipping(
  dir: string,
  skipDirectory: (relDir: string) => boolean,
): Promise<string[]> {
  const files = await scanInto(dir, "", skipDirectory);
  return files.toSorted();
}

const SKIPPED_SCAN_DIR_NAMES: ReadonlySet<string> = new Set(["coverage", "node_modules"]);

export function isSkippedScanDirectory(
  relDir: string,
  config: Pick<KamskiConfig, "outDir" | "publicDir">,
): boolean {
  const name = relDir.slice(relDir.lastIndexOf("/") + 1);
  return (
    name.startsWith(".") ||
    SKIPPED_SCAN_DIR_NAMES.has(name) ||
    relDir === "test" ||
    relDir === config.outDir ||
    relDir === config.publicDir
  );
}

async function scanInto(
  dir: string,
  prefix: string,
  skipDirectory: (relDir: string) => boolean,
): Promise<string[]> {
  if (!existsSync(dir)) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true }),
    groups = await Promise.all(
      entries.map(async (entry): Promise<string[]> => {
        const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
        if (!entry.isDirectory()) {
          return [rel];
        }
        if (skipDirectory(rel)) {
          return [];
        }
        const nested = await scanInto(join(dir, entry.name), rel, skipDirectory);
        return nested;
      }),
    );
  return groups.flat();
}

export async function scanFeedFiles(root: string, config: KamskiConfig): Promise<string[]> {
  const files = await scanFiles(join(root, config.feedsDir));
  return files.filter((file) => file.endsWith(".ts"));
}

export async function scanIslandFiles(islandsAbs: string): Promise<string[]> {
  const files = await scanFiles(islandsAbs);
  return files.filter((file) => file.endsWith(".tsx") || file.endsWith(".ts"));
}

export async function copyPublicFiles(args: {
  root: string;
  publicDir: string;
  outDir: string;
  files: readonly string[];
  written: string[];
}): Promise<void> {
  const publicAbs = join(args.root, args.publicDir),
    publicFiles = args.files.filter((file) => file !== "_headers");
  await Promise.all(
    publicFiles.map(async (file) => {
      await copyFileWithDirs(join(publicAbs, file), join(args.outDir, file));
    }),
  );
  recordWritten(
    args.written,
    args.root,
    publicFiles.map((file) => join(args.outDir, file)),
  );
}

export function partitionRendered(rendered: readonly RenderAllItem[]): {
  routes: RenderedRoute[];
  skipped: string[];
  notes: string[];
} {
  const routes: RenderedRoute[] = [];
  const skipped: string[] = [];
  const notes: string[] = [];
  for (const item of rendered) {
    if ("skipped" in item) {
      skipped.push(item.path);
      if (item.note !== undefined) {
        notes.push(item.note);
      }
    } else {
      routes.push(item);
    }
  }
  return { notes, routes, skipped };
}

const defaultExportPatterns = [
  /^\s*export\s+default\b/mu,
  /^\s*export\s*\{[^}]*\bas\s+default\s*[,}]/mu,
  /^\s*export\s*\{[^}]*\bdefault\s*(?:\}|,[^}]*\})\s*from\b/mu,
];

export function islandFileHasDefaultExport(source: string): boolean {
  return defaultExportPatterns.some((pattern) => pattern.test(source));
}

export function assertUniqueIslandNames(files: readonly string[]): void {
  const seen = new Set<string>();
  for (const file of files) {
    const name = islandNameFromFile(file);
    if (seen.has(name)) {
      throw new Error(`duplicate island name "${name}" (from ${file})`);
    }
    seen.add(name);
  }
}

export async function assertIslandDefaultExports(args: {
  files: readonly string[];
  islandsAbs: string;
}): Promise<void> {
  const sources = await Promise.all(
    args.files.map(async (file) => ({
      file,
      source: await readFile(join(args.islandsAbs, file), "utf8"),
    })),
  );
  for (const { file, source } of sources) {
    if (!islandFileHasDefaultExport(source)) {
      throw new TypeError(
        `island file "${file}" has no default export: every file under islands/ is treated as an island and must default-export its defineIsland(...) result; move helper modules outside islands/`,
      );
    }
  }
}

export async function assertRequiredAssets(args: {
  root: string;
  publicDir: string;
  requiredAssets: readonly string[] | undefined;
  publicFiles: readonly string[];
}): Promise<void> {
  for (const asset of args.requiredAssets ?? []) {
    if (!args.publicFiles.includes(asset)) {
      throw new Error(
        `kamski build: required asset ${asset} is missing from ${args.publicDir}/: declare a prepare plugin that generates it, generate it before the build, or remove it from requiredAssets in kamski.config.ts`,
      );
    }
    const info = await stat(join(args.root, args.publicDir, asset));
    if (info.size === 0) {
      throw new Error(
        `kamski build: required asset ${asset} in ${args.publicDir}/ is empty: declare a prepare plugin that generates it, generate it before the build, or remove it from requiredAssets in kamski.config.ts`,
      );
    }
  }
}

export function assertNoPublicRuntimeCollisions(
  publicFiles: readonly string[],
  pageDeclarations: Readonly<Record<string, PageDeclarationSummary>>,
): void {
  for (const file of publicFiles) {
    const pathname = publicFilePathname(file),
      render = pageDeclarations[pathname]?.render;
    if (render === "server" || render === "client") {
      throw new Error(
        `public file ${file} is served at ${pathname}, which is also the path of a page rendered ${render === "server" ? "on the server" : "in the browser"}: the file would shadow the page, so rename the file or the page`,
      );
    }
  }
}

export function isErrorPagePath(path: string): boolean {
  return path.endsWith("/404") || path.endsWith("/500");
}

export function publicFilePathname(file: string): string {
  if (file === "index.html") {
    return "/";
  }
  if (file.endsWith("/index.html")) {
    return `/${file.slice(0, -"/index.html".length)}`;
  }
  if (file.endsWith(".html")) {
    return `/${file.slice(0, -".html".length)}`;
  }
  return `/${file}`;
}

export function openapiArg(config: KamskiConfig): OpenApiOptions | null {
  return config.openapi === undefined
    ? null
    : { title: config.openapi.title, version: config.openapi.version };
}

export async function writeOpenApiDocument(args: {
  outDir: string;
  file: string | undefined;
  document: Record<string, unknown> | null;
  root: string;
  notes: string[];
  written: string[];
}): Promise<void> {
  if (args.document === null) {
    args.notes.push("openapi output was skipped: the app has no endpoints");
    return;
  }
  await writeTrackedFile({
    content: `${JSON.stringify(args.document, null, 2)}\n`,
    root: args.root,
    target: join(args.outDir, args.file ?? "openapi.json"),
    written: args.written,
  });
}

export function stripQuery(id: string): string {
  const at = id.indexOf("?");
  return at === -1 ? id : id.slice(0, at);
}
