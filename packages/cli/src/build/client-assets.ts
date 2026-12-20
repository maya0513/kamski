import { join } from "node:path";
import type { Plugin } from "vite";
import {
  clientPageSlug,
  clientRouteTable,
  type ClientRoute,
  islandNameFromFile,
  type KamskiConfig,
  layoutPatternsFor,
  type PageDeclarationSummary,
} from "@kamski-js/frontend/internal/build";
import { recordWritten, writeFileWithDirs } from "@kamski-js/core/node";
import {
  clientBoundaryOptions,
  clientBoundaryPlugin,
  type ClientBoundaryOptions,
} from "./client-boundary.ts";
import {
  clientEntrySibling,
  islandEntrySource,
  loaderEntrySource,
  pageEntrySource,
  type LoaderEntryOptions,
} from "./entry-sources.ts";
import type { BackendInputs } from "./backend-inputs.ts";
import { posixPath } from "./posix-path.ts";
import { frameworkModuleSideEffects, type FrameworkAlias } from "./framework-paths.ts";
import { declaredPluginModules } from "./plugin-outputs.ts";
import type { GeneratedPageMessages } from "./i18n-messages.ts";
import { loadVite } from "./lazy-vite.ts";
import { baseViteOptions, type ViteBuildOutput } from "./server-bundle.ts";

export function appClientBoundary(
  root: string,
  config: KamskiConfig,
  backendInputs: BackendInputs,
): ClientBoundaryOptions {
  const plugins = declaredPluginModules(root, config);
  return {
    contentFile: config.contentFile,
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    pluginPaths: plugins.paths,
    pluginSpecifiers: plugins.specifiers,
    root,
    serverAbsDir: posixPath(join(root, config.serverDir)),
    serverFile: backendInputs.serverFile,
  };
}

export interface ClientEntries {
  loaderEntry: string;
  islandInputs: Record<string, string>;
  pageInputs: Record<string, string>;
}

export interface ClientPageFile {
  pattern: string;
  file: string;
  layoutFiles: string[];
}

export interface ClientLoaderPlan {
  pageFiles: ClientPageFile[];
  loader: LoaderEntryOptions;
}

export function clientLoaderPlan(args: {
  islandCount?: number | undefined;
  config: KamskiConfig;
  pages: readonly { pattern: string; file: string }[];
  layouts: readonly { pattern: string; file: string }[];
  declarations: Readonly<Record<string, PageDeclarationSummary>>;
  layoutDeclarations?: Readonly<Record<string, boolean>> | undefined;
  pageMessages?: GeneratedPageMessages | undefined;
}): ClientLoaderPlan {
  const layoutPatterns = args.layouts.map((layout) => layout.pattern),
    routes = clientRouteTable({
      swapNavigation: args.config.swapNavigation,
      declarations: args.declarations,
      pages: args.pages.map((page) => ({
        layout: layoutPatternsFor(layoutPatterns, page.pattern).join("\n"),
        pattern: page.pattern,
      })),
    }),
    layoutFileByPattern = new Map(
      args.layouts
        .filter((layout) => args.layoutDeclarations?.[layout.pattern] === true)
        .map((layout) => [layout.pattern, layout.file]),
    ),
    pageFiles = args.pages
      .filter((page) => args.declarations[page.pattern]?.render === "client")
      .map((page) => ({
        file: page.file,
        layoutFiles: layoutPatternsFor(layoutPatterns, page.pattern).flatMap((pattern) => {
          const file = layoutFileByPattern.get(pattern);
          return file === undefined ? [] : [file];
        }),
        pattern: page.pattern,
      })),
    needsNavigation =
      pageFiles.length > 0 || routes.some((route: ClientRoute) => route.navigation !== "document");
  return {
    loader: needsNavigation
      ? {
          mountIslands: args.islandCount !== 0,
          ...(args.config.i18n === undefined
            ? {}
            : {
                i18n: {
                  defaultLocale: args.config.i18n.defaultLocale,
                  locales: args.config.i18n.locales,
                  prefixDefaultLocale: args.config.i18n.prefixDefaultLocale,
                },
              }),
          lang: args.config.lang,
          ...(args.pageMessages === undefined ? {} : { pageMessages: args.pageMessages }),
          routes,
          title: args.config.title,
        }
      : {},
    pageFiles,
  };
}

export async function writeClientEntries(args: {
  workDir: string;
  islandFiles: readonly string[];
  islandsAbs: string;
  pageFiles: readonly ClientPageFile[];
  routesAbs: string;
  frameworkClient: string;
  loader: LoaderEntryOptions;
}): Promise<ClientEntries> {
  const islandInputs: Record<string, string> = {},
    pageInputs: Record<string, string> = {};
  const loaderEntry = join(args.workDir, "internal", "entry-client.tsx"),
    imageManifestFile = args.loader.imageManifestFile ?? join(args.workDir, "images.ts");
  await Promise.all([
    ...args.islandFiles.map(async (file) => {
      const name = islandNameFromFile(file);
      const entry = join(args.workDir, "internal", `entry-island-${name}.tsx`);
      islandInputs[`islands/${name}`] = entry;
      await writeFileWithDirs(entry, islandEntrySource(join(args.islandsAbs, file)));
    }),
    ...args.pageFiles.map(async (page) => {
      const slug = clientPageSlug(page.pattern);
      const entry = join(args.workDir, "internal", `entry-page-${slug}.tsx`);
      pageInputs[`pages/${slug}`] = entry;
      await writeFileWithDirs(
        entry,
        pageEntrySource(
          join(args.routesAbs, page.file),
          page.layoutFiles.map((file) => join(args.routesAbs, file)),
        ),
      );
    }),
    writeFileWithDirs(
      loaderEntry,
      loaderEntrySource(args.frameworkClient, {
        ...args.loader,
        imageManifestFile,
      }),
    ),
  ]);
  return { islandInputs, loaderEntry, pageInputs };
}

export async function bundleClientAssets(args: {
  root: string;
  outDir: string;
  entries: ClientEntries;
  frameworkClient: string;
  alias: FrameworkAlias[];
  minify: boolean;
  boundary: ClientBoundaryOptions;
  plugins?: Plugin[] | undefined;
  written?: string[] | undefined;
}): Promise<string[]> {
  const { build: viteBuild } = await loadVite();
  const clientAlias = [
      {
        find: /^@kamski-js\/frontend$/u,
        replacement: clientEntrySibling(args.frameworkClient, "frontend"),
      },
      {
        find: /^preact\/jsx-(?:dev-)?runtime$/u,
        replacement: clientEntrySibling(args.frameworkClient, "jsx-runtime"),
      },
      ...args.alias,
    ],
    clientBuild = (await viteBuild({
      ...baseViteOptions(args.root, clientAlias),
      envPrefix: [],
      plugins: [
        clientBoundaryPlugin(clientBoundaryOptions(args.boundary, args.alias)),
        ...(args.plugins ?? []),
      ],
      build: {
        outDir: args.outDir,
        emptyOutDir: true,
        cssCodeSplit: false,
        lib: {
          cssFileName: "client",
          entry: {
            client: args.entries.loaderEntry,
            ...args.entries.islandInputs,
            ...args.entries.pageInputs,
          },
          formats: ["es"],
        },
        rolldownOptions: {
          preserveEntrySignatures: "allow-extension",
          output: {
            entryFileNames: "[name].js",
            chunkFileNames: "shared-[hash].js",
            ...(args.minify ? { minify: true } : {}),
          },
          ...(args.minify
            ? { treeshake: { moduleSideEffects: frameworkModuleSideEffects(clientAlias) } }
            : {}),
        },
      },
    })) as ViteBuildOutput[];
  const outputFiles = clientBuild.flatMap((built) =>
    built.output.map((item) => join(args.outDir, item.fileName)),
  );
  if (args.written !== undefined) {
    recordWritten(args.written, args.root, outputFiles);
  }
  return outputFiles.filter((file) => file.endsWith(".css"));
}

export function clientIslandFiles(
  islandFiles: readonly string[],
  islandTriggers: Record<string, string>,
): string[] {
  return islandFiles.filter((file) => {
    const name = islandNameFromFile(file),
      trigger = islandTriggers[name];
    if (trigger === undefined) {
      throw new Error(
        `island "${name}" (${file}) has no declared hydrate trigger in the server entry`,
      );
    }
    return trigger !== "none";
  });
}

export async function buildClientLoader(args: {
  root: string;
  workDir: string;
  outDir: string;
  islandFiles: readonly string[];
  islandsAbs: string;
  pageFiles: readonly ClientPageFile[];
  routesAbs: string;
  frameworkClient: string;
  alias: FrameworkAlias[];
  written: string[];
  loader: LoaderEntryOptions;
  boundary: ClientBoundaryOptions;
  loadPlugins?: (() => Promise<Plugin[]>) | undefined;
}): Promise<{ cssFiles: string[]; loaderSrc: string | undefined }> {
  if (
    args.islandFiles.length === 0 &&
    args.pageFiles.length === 0 &&
    args.loader.routes === undefined
  ) {
    return { cssFiles: [], loaderSrc: undefined };
  }
  const entries = await writeClientEntries({
    frameworkClient: args.frameworkClient,
    islandFiles: args.islandFiles,
    islandsAbs: args.islandsAbs,
    loader: args.loader,
    pageFiles: args.pageFiles,
    routesAbs: args.routesAbs,
    workDir: args.workDir,
  });
  const cssFiles = await bundleClientAssets({
    alias: args.alias,
    boundary: args.boundary,
    entries,
    frameworkClient: args.frameworkClient,
    minify: true,
    outDir: join(args.outDir, "assets"),
    plugins: args.loadPlugins === undefined ? [] : await args.loadPlugins(),
    root: args.root,
    written: args.written,
  });
  return { cssFiles, loaderSrc: "/assets/client.js" };
}
