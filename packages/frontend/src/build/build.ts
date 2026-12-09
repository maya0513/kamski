import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { collectBackendInputs, frameworkDir } from "./backend-inputs.ts";
import { writeBuildExtras, writeRenderedPages, writeServerEntry } from "./build-outputs.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import { generateImages } from "./image-generation.ts";
import type { DispatchHooks } from "@kamski-js/backend";
import { type KamskiConfig, resolveConfig } from "../config.ts";
import { islandNameFromFile } from "../render/island.ts";
import { loadVite } from "./lazy-vite.ts";
import {
  buildRouteManifest,
  type ExpandedPath,
  type RenderMode,
  type RouteManifest,
} from "../routing/manifest.ts";
import type { Middleware } from "../routing/middleware.ts";
import type { RuntimeRenderResult } from "../routing/runtime.ts";
import {
  assertIslandDefaultExports,
  assertNoPublicSsrCollisions,
  copyPublicFiles,
  generateClientModuleEarly,
  pageCacheModuleSource,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type RenderAllItem,
} from "./build-helpers.ts";

export { scanFiles } from "./build-helpers.ts";
import { islandEntrySource, loaderEntrySource } from "./server-entry.ts";

export { clientModuleSource } from "./client-module.ts";
export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
} from "./server-entry.ts";
export interface BuildResult {
  written: string[];
  skipped: string[];
  endpoints: { file: string; method: string; path: string }[];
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
  renderFeeds(): Promise<{ path: string; xml: string }[]>;
  enumerateStaticPaths(): Promise<Record<string, ExpandedPath[]>>;
  bindEnv?(env: unknown): void;
  endpointList: { file: string; method: string; path: string }[];
  features: { endpointCount: number; hasLoad: boolean };
  middleware: Middleware | null;
  hooks: DispatchHooks | null;
  openApiDocument: Record<string, unknown> | null;
}

export async function loadAppConfig(root: string): Promise<KamskiConfig> {
  const configFile = join(root, "kamski.config.ts");
  if (!existsSync(configFile)) {
    return resolveConfig();
  }
  const { loadConfigFromFile } = await loadVite();
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configFile);
  const { config } = loaded as { config: Partial<KamskiConfig> };
  return resolveConfig(config);
}

export interface BuiltApp {
  config: KamskiConfig;
  entry: ServerEntryModule;
  manifest: RouteManifest;
}

export async function buildAndLoadApp(root: string): Promise<BuiltApp> {
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = assertServerEntryModule(await import(pathToFileURL(bundleFile).href));
  return { config, entry, manifest };
}

const SERVER_ENTRY_FUNCTIONS = [
  "renderAll",
  "renderRoute",
  "renderRuntimeRoute",
  "executeBackend",
  "renderFeeds",
  "enumerateStaticPaths",
] as const;

export function assertServerEntryModule(value: unknown): ServerEntryModule {
  if (typeof value !== "object" || value === null) {
    throw new Error("kamski server entry must be an object");
  }
  const entry = value as Record<string, unknown>;
  for (const name of SERVER_ENTRY_FUNCTIONS) {
    if (typeof entry[name] !== "function") {
      throw new TypeError(
        `kamski server entry is missing the ${name} function: the generated entry does not match this version of the framework`,
      );
    }
  }
  if (entry.bindEnv !== undefined && typeof entry.bindEnv !== "function") {
    throw new Error("kamski server entry bindEnv must be a function");
  }
  if (typeof entry.pageModes !== "object" || entry.pageModes === null) {
    throw new Error("kamski server entry pageModes must be an object");
  }
  if (!Array.isArray(entry.endpointList)) {
    throw new TypeError("kamski server entry endpointList must be an array");
  }
  if (typeof entry.features !== "object" || entry.features === null) {
    throw new Error("kamski server entry features must be an object");
  }
  if (entry.middleware !== null && typeof entry.middleware !== "function") {
    throw new Error("kamski server entry middleware must be a function or null");
  }
  if (entry.hooks !== null && typeof entry.hooks !== "object") {
    throw new Error("kamski server entry hooks must be an object or null");
  }
  if (entry.openApiDocument !== null && typeof entry.openApiDocument !== "object") {
    throw new Error("kamski server entry openApiDocument must be an object or null");
  }
  return value as ServerEntryModule;
}

export function frameworkEntries(here: string = frameworkDir()): {
  index: string;
  client: string;
  internal: string;
} {
  const index = existsSync(join(here, "index.ts"))
      ? join(here, "index.ts")
      : join(here, "index.js"),
    client = existsSync(join(here, "client", "client.ts"))
      ? join(here, "client", "client.ts")
      : join(here, "client", "client.js"),
    internal = existsSync(join(here, "internal.ts"))
      ? join(here, "internal.ts")
      : join(here, "internal.js");
  return { client, index, internal };
}

async function buildServerBundle(args: {
  alias: { find: string | RegExp; replacement: string }[];
  entry: string;
  outDir: string;
  root: string;
}): Promise<void> {
  const { build: viteBuild } = await loadVite();
  await viteBuild({
    build: { emptyOutDir: true, outDir: args.outDir, ssr: args.entry },
    configFile: false,
    ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    resolve: { alias: args.alias },
    root: args.root,
  });
}

async function scanFeedFiles(root: string, config: KamskiConfig): Promise<string[]> {
  const files = await scanFiles(join(root, config.feedsDir));
  return files.filter((file) => file.endsWith(".ts"));
}

export async function buildApp(rootInput: string): Promise<BuildResult> {
  const root = resolve(rootInput),
    config = await loadAppConfig(root),
    routesAbs = join(root, config.routesDir),
    islandsAbs = join(root, config.islandsDir),
    outDir = join(root, config.outDir),
    workDir = join(root, ".kamski"),
    framework = frameworkEntries(),
    routeFiles = await scanFiles(routesAbs),
    manifest = buildRouteManifest(routeFiles),
    pages = manifest.routes,
    backendInputs = await collectBackendInputs(root, config),
    feedsFiles = await scanFeedFiles(root, config),
    allIslandFiles = await scanFiles(islandsAbs),
    islandFiles = allIslandFiles.filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));

  const seenIslandNames = new Set<string>();
  for (const file of islandFiles) {
    const name = islandNameFromFile(file);
    if (seenIslandNames.has(name)) {
      throw new Error(`duplicate island name "${name}" (from ${file})`);
    }
    seenIslandNames.add(name);
  }
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });

  const cloudflareStash = await prepareWorkDir(workDir);
  await writeFile(join(workDir, "page-cache.ts"), pageCacheModuleSource(framework.internal));

  const images = await generateImages({
    config,
    frameworkInternal: framework.internal,
    manifestFile: join(workDir, "images.ts"),
    root,
    stagingDir: workDir,
  });

  const alias: { find: string | RegExp; replacement: string }[] = [
    { find: "@kamski-js/frontend/client", replacement: framework.client },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
  ];
  if (backendInputs.backend !== null) {
    alias.push({ find: /^@kamski-js\/backend$/u, replacement: backendInputs.backend.index });
  }

  await generateClientModuleEarly({
    buildBundle: async (entry, bundleOutDir) => {
      await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
    },
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    endpointsFiles: backendInputs.endpointsFiles,
    workDir,
  });

  const serverEntry = await writeServerEntry({
    backendInputs,
    config,
    feedsFiles,
    framework,
    islandFiles,
    islandsAbs,
    manifest,
    pages,
    root,
    workDir,
  });

  await buildServerBundle({ alias, entry: serverEntry, outDir: join(workDir, "server"), root });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  assertNoPublicSsrCollisions(
    await scanFiles(join(root, config.publicDir)),
    serverModule.pageModes,
  );
  const { routes, skipped, notes } = partitionRendered(await serverModule.renderAll(config));
  const feedOutputs = await serverModule.renderFeeds();

  const written: string[] = [];
  const usedIslandNames = new Set(routes.flatMap((r) => r.page.islands.map((i) => i.name)));
  const navigation = config.clientNavigation === true;
  const loaderSrc =
    usedIslandNames.size > 0 || navigation
      ? await buildClientAssets({
          root,
          workDir,
          outDir,
          islandFiles,
          islandsAbs,
          usedIslandNames,
          frameworkClient: framework.client,
          alias,
          written,
          navigation,
        })
      : undefined;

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
  await writeBuildExtras({
    feedOutputs,
    frameworkInternal: framework.internal,
    imageFiles: images.files,
    outDir,
    pagePaths: routes.map((route) => route.path),
    root,
    site: config.site,
    stagingDir: workDir,
    workDir,
    written,
  });
  await writeCloudflareOutput({
    config,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
    root,
    stash: cloudflareStash,
    workDir,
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
  const sortedWritten = written.toSorted();
  return { endpoints, notes, outDir, skipped, written: sortedWritten };
}

interface ClientAssetsArgs {
  root: string;
  workDir: string;
  outDir: string;
  islandFiles: string[];
  islandsAbs: string;
  usedIslandNames: Set<string>;
  frameworkClient: string;
  alias: { find: string | RegExp; replacement: string }[];
  written: string[];
  navigation: boolean;
}

interface ViteBuildOutput {
  output: { fileName: string }[];
}

async function buildClientAssets(args: ClientAssetsArgs): Promise<string> {
  const islandInputs: Record<string, string> = {};
  for (const file of args.islandFiles) {
    const name = islandNameFromFile(file);
    if (args.usedIslandNames.has(name)) {
      const entry = join(args.workDir, `entry-island-${name}.tsx`);
      await writeFile(entry, islandEntrySource(join(args.islandsAbs, file)));
      islandInputs[`islands/${name}`] = entry;
    }
  }
  const loaderEntry = join(args.workDir, "entry-client.tsx");
  await writeFile(
    loaderEntry,
    loaderEntrySource(args.frameworkClient, { navigation: args.navigation }),
  );
  const { build: viteBuild } = await loadVite();
  const assetsDir = join(args.outDir, "assets"),
    frameworkRoot = join(dirname(args.frameworkClient), ".."),
    clientBuild = (await viteBuild({
      root: args.root,
      configFile: false,
      publicDir: false,
      logLevel: "warn",
      oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
      resolve: { alias: args.alias },
      build: {
        outDir: assetsDir,
        emptyOutDir: true,
        lib: { entry: { client: loaderEntry, ...islandInputs }, formats: ["es"] },
        rolldownOptions: {
          output: { entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js", minify: true },
          treeshake: {
            moduleSideEffects: (id: string): boolean => {
              const path = id.replace(/\?.*$/u, "");
              return !path.startsWith(`${frameworkRoot}/`);
            },
          },
        },
      },
    })) as ViteBuildOutput[];
  for (const built of clientBuild) {
    for (const item of built.output) {
      args.written.push(relative(args.root, join(assetsDir, item.fileName)));
    }
  }
  return "/assets/client.js";
}
