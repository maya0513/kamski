import { join } from "node:path";
import {
  appShellLines,
  backendSource,
  cspNonceSource,
  feedsSource,
  hooksSource,
  islandImportLines,
  islandInfoLines,
  islandValidationLines,
  layoutLines,
  middlewareLines,
  moduleImportLines,
  modulesRecordLines,
  type ServerModuleRef,
} from "./generated-sources.ts";
import { pageCacheSource } from "./page-cache-source.ts";
import { ctxSource } from "./entry-sources.ts";
import { renderFunctionsSource, runtimeFunctionsSource } from "./runtime-source.ts";
import type { OpenApiOptions } from "@kamski-js/backend";

interface ServerEntrySourceArgs {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  errorFile: string | null;
  pages: { pattern: string; file: string; markdown?: boolean }[];
  layouts: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkInternal: string;
  middlewareFile?: string | null;
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: OpenApiOptions | null;
  serverFile: string | null;
  dev?: boolean | undefined;
  feedsFiles?: string[];
  feedsAbsDir?: string;
  imagesManifestFile?: string;
  pageCacheFile: string;
}

function frameworkImportLines(args: ServerEntrySourceArgs, feedsFiles: string[]): string[] {
  return [
    "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。",
    'import { h, type ComponentType, type VNode } from "preact";',
    "import {",
    ...(feedsFiles.length > 0 ? ["  assertFeedDefinition,", "  renderFeed,"] : []),
    "  assertNoEndpointConflicts,",
    "  assertPageCacheStoreDeclaration,",
    "  assertRouteModuleDeclarations,",
    "  cacheKeyFor,",
    "  composePage,",
    "  createPrefixedPageCacheStore,",
    "  expandStaticPaths,",
    "  layoutPatternsFor,",
    "  markdownRoute,",
    "  normalizePageCache,",
    "  renderPageResolved,",
    "  renderPageStream,",
    "  routeModule,",
    "  requestMayUseCache,",
    "  resolvePageCacheStore,",
    "  resolveLoadOutcome,",
    "  type ExpandedPath,",
    "  type IslandInfo,",
    "  type KamskiConfig,",
    "  type LayoutProps,",
    "  type LoadOutcome,",
    "  type Middleware,",
    "  type PageCacheStore,",
    "  type PageMeta,",
    "  type RenderedPage,",
    "  type RenderMode,",
    "  type RouteModule,",
    "  type RuntimeHooks,",
    "  type RuntimeStreamResult,",
    `} from ${JSON.stringify(args.frameworkInternal)};`,
  ];
}

export function serverEntrySource(args: ServerEntrySourceArgs): string {
  assertBackendReady(args);
  const feedsFiles = args.feedsFiles ?? [],
    feedsAbsDir = args.feedsAbsDir ?? join(args.root, "feeds"),
    imagesManifestFile = args.imagesManifestFile ?? join(args.root, ".kamski", "images.ts"),
    normalized: NormalizedServerEntrySourceArgs = {
      ...args,
      feedsAbsDir,
      feedsFiles,
      imagesManifestFile,
    };
  const modules: ServerModuleRef[] = args.pages.map((page) =>
    page.markdown === true
      ? { key: page.pattern, file: page.file, markdown: true }
      : { key: page.pattern, file: page.file },
  );
  if (args.notfoundFile !== null) {
    modules.push({ key: "/404", file: args.notfoundFile });
  }
  if (args.errorFile !== null) {
    modules.push({ key: "/500", file: args.errorFile });
  }
  const { lines: importedLines, middlewareFile } = appImportLines(normalized);
  const lines: string[] = [
    ...frameworkImportLines(args, feedsFiles),
    ...importedLines,
    ...moduleImportLines({ modules, root: args.root, routesDir: args.routesDir }),
    ...islandImportLines(args.islandFiles, args.islandsAbsDir),
    ...islandValidationLines(args.islandFiles),
    ...islandInfoLines(args.islandFiles),
    ...modulesRecordLines(modules),
    ...layoutLines(args.layouts),
    ...middlewareLines(middlewareFile !== null),
    ...appShellLines(args.appFile),
    ...ctxSource(args.serverFile !== null),
    ...hooksSource(args.serverFile !== null),
    ...cspNonceSource(args.serverFile !== null),
    ...backendSource(args),
    ...feedsSource(feedsFiles),
    ...pageCacheSource(args.pageCacheFile, {
      dev: args.dev,
      hasServerFile: args.serverFile !== null,
    }),
    "export const features = {",
    "  endpointCount: endpointList.length,",
    "  hasLoad: Object.values(modules).some((mod) => mod.load !== undefined),",
    "};",
    ...renderFunctionsSource(args.appFile !== null),
    ...runtimeFunctionsSource(),
  ];
  return lines.join("\n");
}

type NormalizedServerEntrySourceArgs = ServerEntrySourceArgs &
  Required<Pick<ServerEntrySourceArgs, "feedsAbsDir" | "feedsFiles" | "imagesManifestFile">>;

function appImportLines(args: NormalizedServerEntrySourceArgs): {
  lines: string[];
  middlewareFile: string | null;
} {
  const lines: string[] = [];
  if (args.appFile !== null) {
    lines.push(
      `import AppShell from ${JSON.stringify(join(args.root, args.routesDir, args.appFile))};`,
    );
  }
  const middlewareFile = args.middlewareFile ?? null;
  if (middlewareFile !== null) {
    lines.push(
      `import middlewareFn from ${JSON.stringify(join(args.root, args.routesDir, middlewareFile))};`,
    );
  }
  if (args.serverFile !== null) {
    lines.push(`import * as appServer from ${JSON.stringify(args.serverFile)};`);
  }
  lines.push(
    ...backendImportLines(args),
    `import { imageManifest } from ${JSON.stringify(args.imagesManifestFile)};`,
  );
  for (const [i, file] of args.feedsFiles.entries()) {
    lines.push(`import feed${i} from ${JSON.stringify(join(args.feedsAbsDir, file))};`);
  }
  for (const [i, layout] of args.layouts.entries()) {
    lines.push(
      `import Layout${i} from ${JSON.stringify(join(args.root, args.routesDir, layout.file))};`,
    );
  }
  return { lines, middlewareFile };
}

function assertBackendReady(args: {
  endpointsFiles: string[];
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: OpenApiOptions | null;
}): void {
  if (
    args.endpointsFiles.length > 0 &&
    (args.backendRouteTable === null || args.backendDispatch === null)
  ) {
    throw new Error("backend modules are required when endpoints exist");
  }
  if (args.openapi !== null && args.endpointsFiles.length > 0 && args.backendIndex === null) {
    throw new Error("backend index module is required when openapi is enabled with endpoints");
  }
}

function backendImportLines(args: {
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backendRouteTable: string | null;
  backendDispatch: string | null;
  backendIndex: string | null;
  openapi: OpenApiOptions | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const lines = [
    `import { createRouteEntries, type DiscoveredEndpoint } from ${JSON.stringify(args.backendRouteTable)};`,
    `import { dispatchRequest } from ${JSON.stringify(args.backendDispatch)};`,
  ];
  if (args.openapi !== null) {
    lines.push(`import { generateOpenApi } from ${JSON.stringify(args.backendIndex)};`);
  }
  for (const [i, file] of args.endpointsFiles.entries()) {
    lines.push(`import endpoint${i} from ${JSON.stringify(join(args.endpointsAbsDir, file))};`);
  }
  return lines;
}

export {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntryTypesSource,
  workerEntrySource,
  wranglerConfigSource,
} from "./entry-sources.ts";
