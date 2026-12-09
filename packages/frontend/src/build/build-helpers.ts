import { existsSync } from "node:fs";
import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { clientModuleSource } from "./client-module.ts";
import { islandNameFromFile } from "../render/island.ts";
import type { KamskiConfig } from "../config.ts";
import type { PageMeta, RenderMode } from "../routing/manifest.ts";
import type { RenderedPage } from "../render/render.ts";

export interface RenderedRoute {
  path: string;
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

export type RenderAllItem = RenderedRoute | { path: string; skipped: true; note?: string };

export async function scanFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true }),
    files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const sub of await scanFiles(full)) {
        files.push(join(entry.name, sub));
      }
    } else {
      files.push(entry.name);
    }
  }
  return files.toSorted();
}

export async function copyPublicFiles(args: {
  root: string;
  publicDir: string;
  outDir: string;
  written: string[];
}): Promise<void> {
  const publicAbs = join(args.root, args.publicDir);
  if (!existsSync(publicAbs)) {
    return;
  }
  const publicFiles = await scanFiles(publicAbs);
  await cp(publicAbs, args.outDir, { recursive: true });
  for (const file of publicFiles) {
    args.written.push(relative(args.root, join(args.outDir, file)));
  }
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
  for (const file of args.files) {
    const source = await readFile(join(args.islandsAbs, file), "utf8");
    if (!islandFileHasDefaultExport(source)) {
      throw new Error(
        `island file "${file}" has no default export: every file under islands/ is treated as an island and must default-export its defineIsland(...) result; move helper modules outside islands/`,
      );
    }
  }
}

export function assertNoPublicSsrCollisions(
  publicFiles: readonly string[],
  pageModes: Readonly<Record<string, RenderMode>>,
): void {
  for (const file of publicFiles) {
    const pathname = publicFilePathname(file);
    if (pageModes[pathname] === "ssr") {
      throw new Error(
        `public file ${file} is served at ${pathname}, which is also the path of an SSR page: the file would shadow the page, so rename the file or the page`,
      );
    }
  }
}

function publicFilePathname(file: string): string {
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

export function pageCacheModuleSource(frameworkInternal: string): string {
  return [
    "// kamski build が生成するページキャッシュの共有モジュール。手で編集しないこと。",
    `import { PageCache, type PageMeta, type RenderedPage } from ${JSON.stringify(frameworkInternal)};`,
    "export const pageCache = new PageCache<{ title: string; meta: PageMeta | undefined; page: RenderedPage }>();",
    "export function invalidatePageCache(tags: string[]): void {",
    "  pageCache.invalidateTags(tags);",
    "}",
    "",
  ].join("\n");
}

export function pageCacheSource(pageCacheFile: string): string[] {
  return [
    "const pageCacheDecls = new Map<string, { ttlMs: number; tags: string[] }>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    "  }",
    "}",
    `import { pageCache } from ${JSON.stringify(pageCacheFile)};`,
    `export { invalidatePageCache } from ${JSON.stringify(pageCacheFile)};`,
  ];
}

export function feedsSource(feedsFiles: string[]): string[] {
  if (feedsFiles.length === 0) {
    return [
      "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
      "  return [];",
      "}",
    ];
  }
  return [
    "const feedDefinitions = [",
    ...feedsFiles.map((file, i) => `  assertFeedDefinition(feed${i}, ${JSON.stringify(file)}),`),
    "];",
    "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
    "  const ctx = await ensureCtx();",
    "  return Promise.all(feedDefinitions.map(async (definition) => renderFeed(definition, { ctx })));",
    "}",
  ];
}

export function hooksSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return ["export const hooks: RuntimeHooks<AppCtx> | null = null;"];
  }
  return [
    'const hooksExport: unknown = Reflect.get(appServer, "hooks");',
    "if (hooksExport !== undefined) {",
    '  if (typeof hooksExport !== "object" || hooksExport === null) {',
    '    throw new Error("kamski server file hooks must be an object");',
    "  }",
    '  for (const key of ["onRequest", "onResponse", "onError"]) {',
    "    const member: unknown = Reflect.get(hooksExport, key);",
    '    if (member !== undefined && typeof member !== "function") {',
    '      throw new Error("kamski server file hooks." + key + " must be a function");',
    "    }",
    "  }",
    "}",
    "export const hooks: RuntimeHooks<AppCtx> | null = (hooksExport ?? null) as RuntimeHooks<AppCtx> | null;",
  ];
}

export function cspNonceSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return ["const cspNonce: ((request: Request) => string | undefined) | null = null;"];
  }
  return [
    'const cspNonceExport: unknown = Reflect.get(appServer, "cspNonce");',
    'if (cspNonceExport !== undefined && typeof cspNonceExport !== "function") {',
    '  throw new Error("kamski server file cspNonce must be a function");',
    "}",
    "const cspNonce: ((request: Request) => string | undefined) | null = (cspNonceExport ?? null) as ((request: Request) => string | undefined) | null;",
  ];
}

export function backendSource(args: {
  pages: { pattern: string }[];
  endpointsFiles: string[];
  openapi: { title: string; version: string } | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [
      "export const endpointList: { file: string; method: string; path: string }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
      "  return null;",
      "}",
    ];
  }
  return [
    "const discoveredEndpoints: DiscoveredEndpoint[] = [",
    ...args.endpointsFiles.map(
      (file, i) => `  { endpoint: endpoint${i}, file: ${JSON.stringify(file)} },`,
    ),
    "];",
    "const backendRoutes = createRouteEntries(discoveredEndpoints);",
    `assertNoEndpointConflicts(${JSON.stringify(args.pages.map((page) => page.pattern))}, backendRoutes);`,
    "export const endpointList: { file: string; method: string; path: string }[] =",
    "  discoveredEndpoints.map((found) => ({",
    "    file: found.file,",
    "    method: found.endpoint.method,",
    "    path: found.endpoint.path,",
    "  }));",
    args.openapi === null
      ? "export const openApiDocument: Record<string, unknown> | null = null;"
      : `export const openApiDocument: Record<string, unknown> | null = generateOpenApi(backendRoutes, ${JSON.stringify(args.openapi)});`,
    "export async function executeBackend(request: Request): Promise<Response | null> {",
    "  return dispatchRequest(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    ...(hooks === null ? {} : { hooks }),",
    "  });",
    "}",
  ];
}

export function openapiArg(config: KamskiConfig): { title: string; version: string } | null {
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
  const target = join(args.outDir, args.file ?? "openapi.json");
  await writeFile(target, `${JSON.stringify(args.document, null, 2)}\n`);
  args.written.push(relative(args.root, target));
}

export function discoveryEntrySource(
  endpointsFiles: readonly string[],
  endpointsAbsDir: string,
): string {
  const lines = endpointsFiles.map(
    (file, i) => `import endpoint${i} from ${JSON.stringify(join(endpointsAbsDir, file))};`,
  );
  if (endpointsFiles.length > 0) {
    lines.push(
      'import { bodyFieldShapes, hasUndescribedBody, isMultipartBody, isSseOutput } from "@kamski-js/backend";',
    );
  }
  lines.push("export const endpointList = [");
  for (const [i, file] of endpointsFiles.entries()) {
    lines.push(
      `  { fields: bodyFieldShapes(endpoint${i}.input.body), file: ${JSON.stringify(file)}, method: endpoint${i}.method, multipart: isMultipartBody(endpoint${i}.input.body), path: endpoint${i}.path, sse: isSseOutput(endpoint${i}.output), undescribedBody: hasUndescribedBody(endpoint${i}.input.body) },`,
    );
  }
  lines.push("];");
  return `${lines.join("\n")}\n`;
}

export interface DiscoveryModule {
  endpointList: {
    file: string;
    method: string;
    multipart: boolean;
    path: string;
    sse: boolean;
    fields?: Record<string, { array?: boolean; kind?: string; required?: boolean }>;
    undescribedBody: boolean;
  }[];
}

export function assertDiscoveryModule(value: unknown): DiscoveryModule {
  if (typeof value !== "object" || value === null) {
    throw new Error("kamski endpoint discovery produced an invalid module");
  }
  const list: unknown = (value as { endpointList?: unknown }).endpointList;
  if (!Array.isArray(list)) {
    throw new TypeError("kamski endpoint discovery produced an invalid endpoint list");
  }
  for (const item of list) {
    if (
      typeof item !== "object" ||
      item === null ||
      typeof (item as { file?: unknown }).file !== "string" ||
      typeof (item as { method?: unknown }).method !== "string" ||
      typeof (item as { path?: unknown }).path !== "string" ||
      typeof (item as { multipart?: unknown }).multipart !== "boolean" ||
      typeof (item as { sse?: unknown }).sse !== "boolean" ||
      typeof (item as { undescribedBody?: unknown }).undescribedBody !== "boolean"
    ) {
      throw new Error("kamski endpoint discovery produced an invalid endpoint entry");
    }
  }
  return value as DiscoveryModule;
}

export type SsrBundleBuilder = (entry: string, outDir: string) => Promise<void>;

export async function generateClientModuleEarly(args: {
  workDir: string;
  endpointsFiles: readonly string[];
  endpointsAbsDir: string;
  buildBundle: SsrBundleBuilder;
}): Promise<void> {
  if (args.endpointsFiles.length === 0) {
    return;
  }
  const entry = join(args.workDir, "entry-discovery.ts");
  await writeFile(entry, discoveryEntrySource(args.endpointsFiles, args.endpointsAbsDir));
  const outDir = join(args.workDir, "discovery");
  await args.buildBundle(entry, outDir);
  const mod: unknown = await import(pathToFileURL(join(outDir, "entry-discovery.js")).href);
  const { endpointList } = assertDiscoveryModule(mod);
  await writeClientModule(args.workDir, endpointList, args.endpointsAbsDir);
}

export async function writeClientModule(
  workDir: string,
  endpointList: readonly {
    file: string;
    method: string;
    multipart: boolean;
    path: string;
    sse: boolean;
    fields?: Record<string, { array?: boolean; kind?: string; required?: boolean }>;
    undescribedBody?: boolean;
  }[],
  endpointsAbsDir: string,
): Promise<void> {
  if (endpointList.length === 0) {
    return;
  }
  await writeFile(
    join(workDir, "client.ts"),
    clientModuleSource({
      endpoints: endpointList.map((ep) => ({
        absPath: join(endpointsAbsDir, ep.file),
        ...(ep.fields === undefined ? {} : { fields: ep.fields }),
        ...(ep.undescribedBody === true ? { formUnavailable: true } : {}),
        ...(ep.sse ? { sse: true } : {}),
        key: `${ep.method} ${ep.path}`,
        method: ep.method,
        multipart: ep.multipart,
        path: ep.path,
      })),
    }),
  );
}
