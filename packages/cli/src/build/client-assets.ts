import { join } from "node:path";
import { clientPageSlug, type ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import type { BackendInputs } from "./backend-inputs.ts";
import type { ClientBoundaryOptions } from "./client-boundary.ts";
import type { LoaderRoute } from "./entry-sources.ts";
import type { PageMessages } from "./i18n-messages.ts";
import { declaredPluginModules } from "./plugin-outputs.ts";
import { toPosix } from "./shared.ts";

export function appClientBoundary(
  root: string,
  config: ResolvedKamskiConfig,
  backendInputs: BackendInputs,
): ClientBoundaryOptions {
  const pluginModules = declaredPluginModules(root, config);
  return {
    contentFile: config.contentFile,
    markdownFile: config.markdownFile,
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    pluginPaths: pluginModules.paths,
    pluginSpecifiers: pluginModules.specifiers,
    root,
    serverAbsDir: toPosix(join(root, config.serverDir)),
    serverFile: backendInputs.serverFile,
  };
}

function islandName(file: string): string {
  const base = file.split("/").at(-1) as string;
  return base.replace(/\.(?:tsx|ts|jsx|js)$/u, "");
}

export function clientIslandFiles(
  islandFiles: readonly string[],
  triggers: Readonly<Record<string, string>>,
): string[] {
  const files: string[] = [];
  for (const file of islandFiles) {
    const name = islandName(file);
    const trigger = triggers[name];
    if (trigger === undefined) {
      throw new Error(
        `island "${name}" (${file}) has no declared hydrate trigger in the server entry`,
      );
    }
    if (trigger !== "none") {
      files.push(file);
    }
  }
  return files;
}

export interface PageDeclarationLike {
  navigation?: string | undefined;
  prefetch?: { freshFor: string; on: "intent" } | undefined;
  render: string;
}

export interface ClientLoaderPlan {
  loader: {
    i18n?: { defaultLocale: string; locales: string[]; prefixDefaultLocale: boolean } | undefined;
    lang: string;
    pageMessages?: PageMessages | undefined;
    routes: LoaderRoute[];
    title: string;
  };
  needsLoader: boolean;
  pageFiles: { file: string; layoutFiles: string[]; pattern: string }[];
}

export function clientLoaderPlan(args: {
  config: ResolvedKamskiConfig;
  declarations: Readonly<Record<string, PageDeclarationLike>>;
  islandCount?: number | undefined;
  layoutDeclarations?: Readonly<Record<string, boolean>> | undefined;
  layouts: readonly { file: string; pattern: string }[];
  pageMessages?: PageMessages | undefined;
  pages: readonly { file: string; pattern: string }[];
}): ClientLoaderPlan {
  const routes: LoaderRoute[] = [];
  const pageFiles: ClientLoaderPlan["pageFiles"] = [];
  let hasClient = false;
  let hasSwap = false;
  for (const page of args.pages) {
    const declaration = args.declarations[page.pattern];
    if (declaration === undefined) {
      throw new Error(`missing page declaration for ${page.pattern}`);
    }
    const navigation =
      declaration.navigation ??
      (declaration.render === "client"
        ? "spa"
        : args.config.swapNavigation === true
          ? "swap"
          : "document");
    const chain = args.layouts.filter(
      (layout) =>
        layout.pattern === "/" ||
        page.pattern === layout.pattern ||
        page.pattern.startsWith(`${layout.pattern}/`),
    );
    const layout = chain.at(-1)?.pattern ?? "/";
    const route: LoaderRoute = {
      layout,
      navigation,
      pattern: page.pattern,
      ...(declaration.prefetch === undefined ? {} : { prefetch: declaration.prefetch }),
      render: declaration.render,
      ...(declaration.render === "client"
        ? { src: `/assets/pages/${clientPageSlug(page.pattern)}.js` }
        : {}),
    };
    routes.push(route);
    if (declaration.render === "client") {
      hasClient = true;
      pageFiles.push({
        file: page.file,
        layoutFiles: chain
          .filter((entry) => args.layoutDeclarations?.[entry.pattern] === true)
          .map((entry) => entry.file),
        pattern: page.pattern,
      });
    }
    if (navigation === "swap" || navigation === "spa") {
      hasSwap = true;
    }
  }
  const needsLoader = hasClient || hasSwap || (args.islandCount ?? 0) > 0;
  return {
    loader: {
      ...(args.config.i18n === undefined
        ? {}
        : {
            i18n: {
              defaultLocale: args.config.i18n.defaultLocale,
              locales: [...args.config.i18n.locales],
              prefixDefaultLocale: args.config.i18n.prefixDefaultLocale,
            },
          }),
      lang: args.config.lang,
      ...(args.pageMessages === undefined ? {} : { pageMessages: args.pageMessages }),
      routes: hasClient || hasSwap ? routes : [],
      title: args.config.title,
    },
    needsLoader,
    pageFiles,
  };
}
