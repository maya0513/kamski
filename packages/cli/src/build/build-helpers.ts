import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { isNode, type AstNode } from "./ast-node.ts";
import { parseModuleProgram } from "./parse-module.ts";
import { toPosix } from "./shared.ts";

export interface EndpointListEntry {
  file: string;
  method: string;
  path: string;
  rateLimitRejectsMissingIp?: boolean | undefined;
  transport?: string[] | undefined;
}

export interface BuildResult {
  endpoints: EndpointListEntry[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
  pages: number;
  pluginPaths: string[];
  skipped: string[];
  written: string[];
}

export async function scanFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        files.push(toPosix(relative(dir, path)));
      }
    }
  };
  await walk(dir);
  return files.toSorted();
}

export function isSkippedScanDirectory(
  dir: string,
  config: { outDir: string; publicDir: string },
): boolean {
  const normalized = toPosix(dir).replace(/^\.\//u, "");
  if (normalized === config.outDir || normalized === config.publicDir) {
    return true;
  }
  const segments = normalized.split("/");
  const last = segments.at(-1) as string;
  if (last.startsWith(".")) {
    return true;
  }
  if (last === "node_modules" || last === "coverage") {
    return true;
  }
  if (segments.length === 1 && last === "test") {
    return true;
  }
  return false;
}

export interface RenderedItem {
  note?: string | undefined;
  path: string;
  skipped?: boolean | undefined;
  [key: string]: unknown;
}

export function partitionRendered<T extends RenderedItem>(
  items: readonly T[],
): { notes: string[]; routes: T[]; skipped: string[] } {
  const notes: string[] = [];
  const routes: T[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    if (item.skipped === true) {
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

function publicPathOf(file: string): string {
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

export function assertNoPublicRuntimeCollisions(
  publicFiles: readonly string[],
  pageDeclarations: Readonly<Record<string, { render: string }>>,
): void {
  for (const file of publicFiles) {
    const path = publicPathOf(file);
    const declaration = pageDeclarations[path];
    if (declaration === undefined || declaration.render === "static") {
      continue;
    }
    if (declaration.render === "client") {
      throw new Error(
        `public file ${file} is served at ${path}, which is also the path of a page rendered in the browser: rename the public file or the page`,
      );
    }
    throw new Error(
      `public file ${file} is served at ${path}, which is also the path of a server-rendered page: rename the public file or the page`,
    );
  }
}

function identifierName(node: unknown): string | null {
  return isNode(node) && node.type === "Identifier" ? (node.name as string) : null;
}

export function islandFileHasDefaultExport(source: string): boolean {
  let program: AstNode | undefined;
  try {
    program = parseModuleProgram(source, "island.tsx");
  } catch {
    return false;
  }
  for (const entry of program.body as AstNode[]) {
    if (entry.type === "ExportDefaultDeclaration") {
      return true;
    }
    if (entry.type === "ExportNamedDeclaration") {
      for (const specifier of entry.specifiers as AstNode[]) {
        if (identifierName(specifier.exported) === "default") {
          return true;
        }
      }
    }
  }
  return false;
}

export async function assertIslandDefaultExports(args: {
  files: readonly string[];
  islandsAbs: string;
}): Promise<void> {
  for (const file of args.files) {
    const source = await readFile(join(args.islandsAbs, file), "utf8");
    if (!islandFileHasDefaultExport(source)) {
      throw new Error(
        `island file "${file}" has no default export: default-export the result of defineIsland(...)`,
      );
    }
  }
}

export async function copyPublicFiles(args: {
  files: readonly string[];
  outDir: string;
  publicDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  const outRelative = toPosix(relative(args.root, args.outDir));
  for (const file of args.files) {
    if (file === "_headers" || file === "_redirects") {
      continue;
    }
    const target = join(args.outDir, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(args.root, args.publicDir, file), target);
    const recorded = `${outRelative}/${file}`;
    if (!args.written.includes(recorded)) {
      args.written.push(recorded);
    }
  }
}

export async function assertRequiredAssets(args: {
  publicDir: string;
  publicFiles: readonly string[];
  requiredAssets: readonly string[] | undefined;
  root: string;
}): Promise<void> {
  for (const asset of args.requiredAssets ?? []) {
    if (!args.publicFiles.includes(asset)) {
      throw new Error(
        `required asset ${asset} is missing from ${args.publicDir}/: add the file or remove it from requiredAssets`,
      );
    }
    const info = await stat(join(args.root, args.publicDir, asset));
    if (info.size === 0) {
      throw new Error(
        `required asset ${asset} in ${args.publicDir}/ is empty: write the asset or remove it from requiredAssets`,
      );
    }
  }
}

export function openapiArg(
  config: ResolvedKamskiConfig,
): { title: string; version: string } | null {
  if (config.openapi === undefined) {
    return null;
  }
  return { title: config.openapi.title, version: config.openapi.version };
}

export async function writeOpenApiDocument(args: {
  document: Record<string, unknown> | null;
  file: string | undefined;
  notes: string[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  if (args.document === null) {
    args.notes.push("openapi output was skipped: the app has no endpoints");
    return;
  }
  const file = args.file ?? "openapi.json";
  const target = join(args.outDir, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(args.document, null, 2)}\n`);
  const recorded = toPosix(relative(args.root, target));
  const name = recorded.startsWith("../") ? file : recorded;
  const outRelative = toPosix(relative(args.root, args.outDir));
  const finalName = outRelative === "" || outRelative === "." ? file : name;
  if (!args.written.includes(finalName)) {
    args.written.push(finalName);
  }
}
