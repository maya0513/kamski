import type {
  ClientLoadFunction,
  LoadFunction,
  PageCacheDeclaration,
  ReadonlyCtx,
} from "./load.ts";
import type { NavigationKind, RenderKind } from "./navigation.ts";
import type {
  LoadingProps,
  NotFoundProps,
  PageErrorProps,
  SitemapDeclaration,
} from "./page-declaration.ts";
import {
  addPageRoute,
  PAGE_EXTENSIONS,
  patternFor,
  type MarkdownLocaleOptions,
  type RouteDefinition,
} from "./manifest-pages.ts";

export type { MarkdownLocaleOptions, RouteDefinition } from "./manifest-pages.ts";
import { sortByPattern } from "./router.ts";
import type { ComponentChildren, ComponentType } from "preact";

export type RouteFileKind =
  | "page"
  | "api"
  | "layout"
  | "app"
  | "middleware"
  | "notfound"
  | "error"
  | "ignored";

export interface ClassifiedRouteFile {
  kind: RouteFileKind;
  pattern: string;
}

export function classifyRouteFile(relPath: string): ClassifiedRouteFile {
  const normalized = relPath.replaceAll("\\", "/"),
    base = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (base.endsWith(".md")) {
    return base.startsWith("_") || normalized.startsWith("api/")
      ? { kind: "ignored", pattern: "" }
      : { kind: "page", pattern: patternFor(normalized, false) };
  }
  if (!PAGE_EXTENSIONS.some((ext) => base.endsWith(ext))) {
    return { kind: "ignored", pattern: "" };
  }
  if (base.startsWith("_middleware.")) {
    return { kind: "middleware", pattern: "" };
  }
  if (base.startsWith("_layout.")) {
    return { kind: "layout", pattern: patternFor(normalized, true) };
  }
  if (base.startsWith("_app.")) {
    return { kind: "app", pattern: "" };
  }
  if (base.startsWith("_404.")) {
    return { kind: "notfound", pattern: "" };
  }
  if (base.startsWith("_500.")) {
    return { kind: "error", pattern: "" };
  }
  const pattern = patternFor(normalized, false),
    kind: RouteFileKind = normalized.startsWith("api/") ? "api" : "page";
  return { kind, pattern };
}

export interface RouteManifest {
  routes: RouteDefinition[];
  layouts: { pattern: string; file: string }[];
  appFile: string | null;
  notfoundFile: string | null;
  errorFile: string | null;
  middlewareFiles: string[];
}

export function buildRouteManifest(files: string[], i18n?: MarkdownLocaleOptions): RouteManifest {
  const routes: RouteDefinition[] = [],
    layouts: { pattern: string; file: string }[] = [],
    middlewareFiles: string[] = [];
  let appFile: string | null = null;
  let notfoundFile: string | null = null;
  let errorFile: string | null = null;
  const seenPatterns = new Map<string, string>();
  for (const file of files) {
    const classified = classifyRouteFile(file);
    if (classified.kind === "api") {
      throw new Error(
        `routes/api is no longer supported: ${file} — move API routes to the endpoints directory as defineEndpoint() declarations from @kamski-js/backend`,
      );
    }
    if (classified.kind === "page") {
      addPageRoute({
        classifiedPattern: classified.pattern,
        file,
        i18n,
        routes,
        seenPatterns,
      });
    } else if (classified.kind === "layout") {
      layouts.push({ pattern: classified.pattern, file });
    } else if (classified.kind === "app") {
      if (appFile !== null) {
        throw new Error(`multiple _app files: ${appFile} and ${file}`);
      }
      appFile = file;
    } else if (classified.kind === "middleware") {
      middlewareFiles.push(file);
    } else if (classified.kind === "notfound") {
      if (notfoundFile !== null) {
        throw new Error(`multiple _404 files: ${notfoundFile} and ${file}`);
      }
      notfoundFile = file;
    } else if (classified.kind === "error") {
      if (errorFile !== null) {
        throw new Error(`multiple _500 files: ${errorFile} and ${file}`);
      }
      errorFile = file;
    }
  }
  const sortedRoutes = sortByPattern(routes);
  const sortedLayouts = layouts.toSorted((a, b) => a.pattern.length - b.pattern.length);
  const sortedMiddleware = middlewareFiles.toSorted();
  return {
    routes: sortedRoutes,
    layouts: sortedLayouts,
    appFile,
    errorFile,
    notfoundFile,
    middlewareFiles: sortedMiddleware,
  };
}

export interface LayoutProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  children?: ComponentChildren;
  locale: Locale;
  pathname: string;
  params: Params;
  slots: Record<string, ComponentChildren>;
  data?: Record<string, unknown> | undefined;
}

export interface StaticPath {
  params: Record<string, string | string[]>;
}

export interface StaticPathsContext<Ctx = unknown, Locale extends string = string> {
  ctx: ReadonlyCtx<Ctx>;
  locale: Locale;
}

export type StaticPathsFunction<Ctx = unknown, Locale extends string = string> = (
  context: StaticPathsContext<Ctx, Locale>,
) => StaticPath[] | Promise<StaticPath[]>;

export interface ExpandedPath {
  path: string;
  params: Record<string, string | string[]>;
}

export interface PageMeta {
  description?: string;
  image?: string;
  imageAlt?: string;
  type?: string;
  canonical?: string;
  robots?: string;
  structuredData?: Record<string, unknown> | Record<string, unknown>[];
  ogImage?: true | { title?: string; description?: string };
}

export type { NavigationKind, RenderKind } from "./navigation.ts";

export type PageTitle<Props = Record<string, unknown>> = string | ((props: Props) => string);

export type PageMetaDeclaration<Props = Record<string, unknown>> =
  | PageMeta
  | ((props: Props) => PageMeta | undefined);

export interface RouteModule {
  default: ComponentType<Record<string, unknown>>;
  render?: RenderKind;
  navigation?: NavigationKind;
  getStaticPaths?: StaticPathsFunction;
  load?:
    | LoadFunction<unknown, string, Record<string, string | string[]>>
    | ClientLoadFunction<string, Record<string, string | string[]>>;
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  loading?: ComponentType<LoadingProps<string, Record<string, string | string[]>>>;
  error?: ComponentType<PageErrorProps<string, Record<string, string | string[]>>>;
  notFound?: ComponentType<NotFoundProps<string, Record<string, string | string[]>>>;
  sitemap?: SitemapDeclaration;
  title?: PageTitle;
  meta?: PageMetaDeclaration;
  data?: Record<string, unknown>;
}

export function renderKindOf(mod: Pick<RouteModule, "render">): RenderKind {
  return mod.render ?? "static";
}

export {
  defineLayout,
  definePage,
  routeModule,
  type ClientPageDeclaration,
  type LayoutDeclaration,
  type LoadingProps,
  type NotFoundProps,
  type PageDeclaration,
  type PageErrorProps,
  type PageProps,
  type RouteModuleInput,
  type ServerPageDeclaration,
  type SitemapDeclaration,
  type StaticPageDeclaration,
} from "./page-declaration.ts";

export {
  assertLayoutDeclaration,
  assertPageMeta,
  assertRouteModuleDeclarations,
} from "./page-validation.ts";
function assertStaticParam(name: string, value: string, pattern: string): void {
  if (typeof value !== "string") {
    throw new TypeError(`static param ${name} for ${pattern} must be a single safe path segment`);
  }
  if (
    value === "" ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0")
  ) {
    throw new Error(`static param ${name} for ${pattern} must be a single safe path segment`);
  }
}

export function expandStaticPaths(pattern: string, entries: StaticPath[]): ExpandedPath[] {
  return entries.map((entry) => {
    if ("props" in entry) {
      throw new Error(
        `getStaticPaths must not return props (${pattern}): move data loading to the page's load function`,
      );
    }
    const { params } = entry;
    const segments = pattern.split("/").filter((seg) => seg.length > 0);
    const out: string[] = [];
    const concreteParams: Record<string, string | string[]> = Object.create(null) as Record<
      string,
      string | string[]
    >;
    for (const segment of segments) {
      if (segment.startsWith("[...") && segment.endsWith("]")) {
        const name = segment.slice(4, -1);
        const value = params[name];
        if (value === undefined) {
          throw new Error(`missing param ${name} for ${pattern}`);
        }
        if (!Array.isArray(value)) {
          throw new TypeError(`rest param ${name} must be an array`);
        }
        for (const part of value) {
          assertStaticParam(name, part, pattern);
        }
        concreteParams[name] = [...value];
        out.push(...value.map((v) => encodeURIComponent(v)));
      } else if (segment.startsWith("[") && segment.endsWith("]")) {
        const name = segment.slice(1, -1);
        const value = params[name];
        if (value === undefined) {
          throw new Error(`missing param ${name} for ${pattern}`);
        }
        if (Array.isArray(value)) {
          throw new TypeError(`param ${name} must be a string`);
        }
        assertStaticParam(name, value, pattern);
        concreteParams[name] = value;
        out.push(encodeURIComponent(value));
      } else {
        out.push(segment);
      }
    }
    return { params: concreteParams, path: `/${out.join("/")}` };
  });
}

export { assertNoEndpointConflicts, layoutPatternsFor, patternsOverlap } from "./router.ts";
