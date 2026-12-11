import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildClientLoader, writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundles } from "./server-bundle.ts";
import type { FeedOutput } from "./feed.ts";
import { loadAppConfig, prepareBuildInputs } from "./prepare-build.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import type { DispatchHooks } from "@kamski-js/backend";
import type { KamskiConfig } from "../config.ts";
import {
  buildRouteManifest,
  type ExpandedPath,
  type RenderMode,
  type RouteManifest,
} from "../routing/manifest.ts";
import type { Middleware } from "../routing/middleware.ts";
import type { RuntimeRenderResult } from "../routing/runtime-result.ts";
import {
  assertNoPublicSsrCollisions,
  copyPublicFiles,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type EndpointSummary,
  type RenderAllItem,
} from "./build-helpers.ts";

export { scanFiles } from "./build-helpers.ts";
export { frameworkEntries } from "./framework-paths.ts";
export { loadAppConfig } from "./prepare-build.ts";
export { clientModuleSource } from "./client-module.ts";
export { islandEntrySource, loaderEntrySource, routeTypesSource } from "./entry-sources.ts";
export { serverEntrySource } from "./server-entry.ts";
export interface BuildResult {
  written: string[];
  skipped: string[];
  endpoints: EndpointSummary[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
}

export interface ServerEntryModule {
  pageModes: Record<string, RenderMode>;
  renderAll(config: KamskiConfig): Promise<RenderAllItem[]>;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  executeBackend(request: Request): Promise<Response | null>;
  getCtx?(): Promise<unknown>;
  renderFeeds(): Promise<FeedOutput[]>;
  enumerateStaticPaths(): Promise<Record<string, ExpandedPath[]>>;
  bindEnv?(env: unknown): void;
  invalidatePageCache?(tags: string[]): Promise<void>;
  endpointList: EndpointSummary[];
  features: { endpointCount: number; hasLoad: boolean };
  middleware: Middleware | null;
  hooks: DispatchHooks | null;
  openApiDocument: Record<string, unknown> | null;
}

export interface BuiltApp {
  config: KamskiConfig;
  entry: ServerEntryModule;
  feedPaths: string[];
  manifest: RouteManifest;
}

export async function buildAndLoadApp(root: string): Promise<BuiltApp> {
  const { feedPaths } = await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = assertServerEntryModule(await import(pathToFileURL(bundleFile).href));
  return { config, entry, feedPaths, manifest };
}

const SERVER_ENTRY_FUNCTIONS = [
  "renderAll",
  "renderRoute",
  "renderRuntimeRoute",
  "executeBackend",
  "renderFeeds",
  "enumerateStaticPaths",
] as const;

const SERVER_ENTRY_MEMBER_CHECKS: readonly {
  name: string;
  ok(value: unknown): boolean;
  message: string;
}[] = [
  {
    message: "kamski server entry bindEnv must be a function",
    name: "bindEnv",
    ok: (value) => value === undefined || typeof value === "function",
  },
  {
    message: "kamski server entry pageModes must be an object",
    name: "pageModes",
    ok: (value) => typeof value === "object" && value !== null,
  },
  {
    message: "kamski server entry endpointList must be an array",
    name: "endpointList",
    ok: (value) => Array.isArray(value),
  },
  {
    message: "kamski server entry features must be an object",
    name: "features",
    ok: (value) => typeof value === "object" && value !== null,
  },
  {
    message: "kamski server entry middleware must be a function or null",
    name: "middleware",
    ok: (value) => value === null || typeof value === "function",
  },
  {
    message: "kamski server entry hooks must be an object or null",
    name: "hooks",
    ok: (value) => value === null || typeof value === "object",
  },
  {
    message: "kamski server entry openApiDocument must be an object or null",
    name: "openApiDocument",
    ok: (value) => value === null || typeof value === "object",
  },
];

export function assertServerEntryModule(value: unknown): ServerEntryModule {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("kamski server entry must be an object");
  }
  const entry = value as Record<string, unknown>;
  for (const name of SERVER_ENTRY_FUNCTIONS) {
    if (typeof entry[name] !== "function") {
      throw new TypeError(
        `kamski server entry is missing the ${name} function: the generated entry does not match this version of the framework`,
      );
    }
  }
  for (const check of SERVER_ENTRY_MEMBER_CHECKS) {
    if (!check.ok(entry[check.name])) {
      throw new TypeError(check.message);
    }
  }
  return value as ServerEntryModule;
}

export async function buildApp(rootInput: string): Promise<BuildResult> {
  const root = resolve(rootInput),
    workDir = join(root, ".kamski");
  let cloudflareStash: string | null = null;
  const prepared = await prepareBuildInputs({
    beforeWorkDirWrites: async () => {
      cloudflareStash = await prepareWorkDir(workDir);
    },
    dev: false,
    includeOpenApi: true,
    root,
    workDir,
  });
  const {
    alias,
    config,
    framework,
    images,
    islandFiles,
    islandsAbs,
    manifest,
    serverEntry,
    variantPairs,
  } = prepared;
  const outDir = join(root, config.outDir),
    pages = manifest.routes;

  const { usedModules, workersBundle } = await buildServerBundles({
    alias,
    frameworkInternal: framework.internal,
    root,
    serverEntry,
    variantPairs,
    workDir,
  });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  assertNoPublicSsrCollisions(
    await scanFiles(join(root, config.publicDir)),
    serverModule.pageModes,
  );
  const { routes, skipped, notes } = partitionRendered(await serverModule.renderAll(config));
  notes.push(...unusedVariantNotes(variantPairs, usedModules));
  const feedOutputs = await serverModule.renderFeeds();

  const written: string[] = [];
  const navigation = config.clientNavigation === true;
  const loaderSrc = await buildClientLoader({
    alias,
    frameworkClient: framework.client,
    islandFiles,
    islandsAbs,
    navigation,
    outDir,
    root,
    workDir,
    written,
  });

  await writeRenderedPages({
    config,
    loaderSrc,
    navigation,
    outDir,
    root,
    routes,
    written,
  });
  await copyPublicFiles({ outDir, publicDir: config.publicDir, root, written });
  await writeOutDirExtras({
    feedOutputs,
    imageFiles: images.files,
    outDir,
    pagePaths: routes.map((route) => route.path),
    root,
    site: config.site,
    workDir,
    written,
  });
  await writeCloudflareOutput({
    config,
    feedPaths: feedOutputs.map((feed) => feed.path),
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
    root,
    stash: cloudflareStash,
    workDir,
    workersBundle,
  });
  if (config.openapi !== undefined) {
    await writeOpenApiDocument({
      document: serverModule.openApiDocument,
      file: config.openapi.file,
      notes,
      outDir,
      root,
      written,
    });
  }
  const endpoints = serverModule.endpointList.toSorted((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
  );
  return {
    endpoints,
    feedPaths: feedOutputs.map((feed) => feed.path),
    notes,
    outDir,
    skipped,
    written: written.toSorted(),
  };
}
