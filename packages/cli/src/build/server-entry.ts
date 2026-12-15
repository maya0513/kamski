import { join } from "node:path";
import { quotedPath } from "./posix-path.ts";
import {
  appShellLines,
  backendSource,
  feedsSource,
  healthSource,
  hooksSource,
  islandImportLines,
  islandInfoLines,
  islandTriggersLines,
  islandValidationLines,
  layoutLines,
  middlewareLines,
  moduleImportLines,
  pluginServerLines,
  type PluginServerRef,
  moduleInitLines,
  modulesRecordLines,
  type ServerModuleRef,
} from "./generated-sources.ts";
import {
  pageCacheDeclLines,
  pageCacheGenerationId,
  pageCacheImportLine,
  pageCacheSource,
} from "./page-cache-source.ts";
import { ctxSource } from "./entry-sources.ts";
import { renderFunctionsSource, runtimeFunctionsSource } from "./runtime-source.ts";
import type { OpenApiOptions } from "@kamski-js/core";
import type { GeneratedPageMessages } from "./i18n-messages.ts";

interface ServerEntrySourceArgs {
  root: string;
  routesDir: string;
  appFile: string | null;
  notfoundFile: string | null;
  errorFile: string | null;
  pages: {
    pattern: string;
    file: string;
    markdown?: boolean;
    markdownFiles?: Record<string, string>;
  }[];
  i18n?: { defaultLocale: string; missingContent: "notFound" | "fallback" } | undefined;
  layouts: { pattern: string; file: string }[];
  islandFiles: string[];
  islandsAbsDir: string;
  frameworkInternal: string;
  frameworkMarkdown: string;
  middlewareFile?: string | null;
  endpointsFiles: string[];
  endpointsAbsDir: string;
  openapi: OpenApiOptions | null;
  maxBodyBytes?: number | undefined;
  serverFile: string | null;
  dev?: boolean | undefined;
  pageCacheGeneration?: string;
  pageMessages?: GeneratedPageMessages | undefined;
  feedsFiles?: string[];
  feedsAbsDir?: string;
  plugins?: readonly PluginServerRef[];
  imagesManifestFile?: string;
  pageCacheFile: string;
}

function frameworkImportLines(
  args: ServerEntrySourceArgs,
  feedsFiles: string[],
  modules: readonly ServerModuleRef[],
): string[] {
  const hasServerFile = args.serverFile !== null;
  return [
    "// kamski build が生成するサーバエントリ。型検査は利用者プロジェクト側で行う。",
    'import { h, type ComponentType, type VNode } from "preact";',
    "import {",
    ...(feedsFiles.length > 0 ? ["  assertFeedDefinition,", "  renderFeed,"] : []),
    ...(args.endpointsFiles.length > 0 ? ["  assertNoEndpointConflicts,"] : []),
    ...(hasServerFile ? ["  assertServerDeclaration,"] : []),
    "  assertLayoutDeclaration,",
    "  assertRouteModuleDeclarations,",
    "  cacheKeyFor,",
    ...((args.plugins ?? []).length > 0
      ? ["  composePluginHooks,", "  composePluginMiddleware,", "  resolveServerPlugin,"]
      : []),
    "  composePage,",
    "  effectiveNavigation,",
    "  expandCacheTags,",
    "  expandStaticPaths,",
    "  generateCspNonce,",
    "  layoutElement,",
    "  layoutPatternsFor,",
    "  normalizePageCache,",
    "  pageMessageText,",
    "  renderPageResolved,",
    "  resolvePageMeta,",
    "  resolvePageTitle,",
    "  renderPageStream,",
    ...(modules.some((mod) => mod.markdown !== true) ? ["  routeModule,"] : []),
    "  requestMayUseCache,",
    "  resolveLoadOutcome,",
    "  triggerToString,",
    "  type ExpandedPath,",
    "  type IslandInfo,",
    "  type KamskiConfig,",
    "  type LayoutProps,",
    "  type LoadingProps,",
    "  type LoadFunction,",
    "  type NavigationKind,",
    "  type PageDeclarationSummary,",
    "  type LoadOutcome,",
    "  type Middleware,",
    "  type NormalizedPageCache,",
    "  type PageMessages,",
    "  type PageMeta,",
    "  type RenderedPage,",
    "  type RouteModule,",
    "  type DispatchHooks,",
    "  type HealthDeclaration,",
    "  type JobsDeclaration,",
    "  type Lifecycle,",
    "  type RuntimeStreamResult,",
    `} from ${quotedPath(args.frameworkInternal)};`,
    'import type { PageCacheStore } from "@kamski-js/stores";',
    'import { alternatesForPath, localizePath, splitLocalePath, type LocaleAlternate } from "@kamski-js/i18n";',
    ...(hasServerFile
      ? [
          args.dev === true
            ? 'import { createPrefixedPageCacheStore, resolvePageCacheStore } from "@kamski-js/stores/internal";'
            : 'import { resolvePageCacheStore } from "@kamski-js/stores/internal";',
        ]
      : []),
    ...(args.pages.some((page) => page.markdown === true)
      ? [
          `import { localizedMarkdownRoute, markdownRoute } from ${quotedPath(args.frameworkMarkdown)};`,
        ]
      : []),
  ];
}

export function serverEntrySource(args: ServerEntrySourceArgs): string {
  const feedsFiles = args.feedsFiles ?? [],
    feedsAbsDir = args.feedsAbsDir ?? join(args.root, "feeds"),
    imagesManifestFile =
      args.imagesManifestFile ?? join(args.root, ".kamski", "internal", "images.ts"),
    normalized: NormalizedServerEntrySourceArgs = {
      ...args,
      feedsAbsDir,
      feedsFiles,
      imagesManifestFile,
    };
  const modules: ServerModuleRef[] = args.pages.map((page) =>
    page.markdown === true
      ? {
          key: page.pattern,
          file: page.file,
          markdown: true,
          ...(page.markdownFiles === undefined
            ? {}
            : { markdownFiles: page.markdownFiles, markdownI18n: args.i18n }),
        }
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
    ...frameworkImportLines(args, feedsFiles, modules),
    ...importedLines,
    ...moduleImportLines({ modules, root: args.root, routesDir: args.routesDir }),
    ...islandImportLines(args.islandFiles, args.islandsAbsDir),
    ...islandValidationLines(args.islandFiles),
    ...islandInfoLines(args.islandFiles),
    ...islandTriggersLines(args.islandFiles),
    ...modulesRecordLines(modules),
    ...layoutLines(args.layouts),
    ...pageCacheDeclLines(args.pageCacheGeneration ?? pageCacheGenerationId()),
    ...moduleInitLines(),
    ...middlewareLines(middlewareFile !== null, (args.plugins ?? []).length > 0),
    ...pluginServerLines(args.plugins ?? []),
    ...appShellLines(args.appFile),
    ...ctxSource(args.serverFile !== null),
    ...hooksSource(args.serverFile !== null, (args.plugins ?? []).length > 0),
    ...healthSource(args.serverFile !== null),
    ...backendSource(args),
    ...feedsSource(feedsFiles),
    ...pageCacheSource({
      dev: args.dev,
      hasServerFile: args.serverFile !== null,
    }),
    "export const features = {",
    "  endpointCount: endpointList.length,",
    "  hasLoad,",
    "};",
    ...renderFunctionsSource(args.appFile !== null, args.pageMessages),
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
      `import AppShell from ${quotedPath(join(args.root, args.routesDir, args.appFile))};`,
    );
  }
  const middlewareFile = args.middlewareFile ?? null;
  if (middlewareFile !== null) {
    lines.push(
      `import middlewareFn from ${quotedPath(join(args.root, args.routesDir, middlewareFile))};`,
    );
  }
  if (args.serverFile !== null) {
    lines.push(`import * as appServer from ${quotedPath(args.serverFile)};`);
  }
  for (const [index, plugin] of (args.plugins ?? []).entries()) {
    lines.push(
      plugin.exportName === "default"
        ? `import plugin${index} from ${quotedPath(plugin.specifier)};`
        : `import { ${plugin.exportName} as plugin${index} } from ${quotedPath(plugin.specifier)};`,
    );
  }
  lines.push(
    ...backendImportLines(args),
    `import { imageManifest } from ${quotedPath(args.imagesManifestFile)};`,
    pageCacheImportLine(args.pageCacheFile),
  );
  for (const [i, file] of args.feedsFiles.entries()) {
    lines.push(`import feed${i} from ${quotedPath(join(args.feedsAbsDir, file))};`);
  }
  for (const [i, layout] of args.layouts.entries()) {
    lines.push(
      `import * as Layout${i} from ${quotedPath(join(args.root, args.routesDir, layout.file))};`,
    );
  }
  return { lines, middlewareFile };
}

function backendImportLines(args: {
  endpointsFiles: string[];
  endpointsAbsDir: string;
  openapi: OpenApiOptions | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const lines = [
    'import { createRouteEntries, type DiscoveredEndpoint } from "@kamski-js/backend/internal";',
    args.openapi === null
      ? 'import { dispatchRequest, dispatchSocket, type SocketTransport } from "@kamski-js/backend";'
      : 'import { dispatchRequest, dispatchSocket, generateOpenApi, type SocketTransport } from "@kamski-js/backend";',
  ];
  for (const [i, file] of args.endpointsFiles.entries()) {
    lines.push(`import endpoint${i} from ${quotedPath(join(args.endpointsAbsDir, file))};`);
  }
  return lines;
}
