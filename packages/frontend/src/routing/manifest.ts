import { isRecord } from "../record.ts";
import type { LoadFunction, PageCacheDeclaration, ReadonlyCtx } from "./load.ts";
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

const PAGE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];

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

function patternFor(relPath: string, layout: boolean): string {
  let noExt = relPath;
  for (const ext of [...PAGE_EXTENSIONS, ".md"]) {
    if (noExt.endsWith(ext)) {
      noExt = noExt.slice(0, -ext.length);
      break;
    }
  }
  const segments = noExt.split("/").filter((seg) => seg.length > 0);
  if (layout) {
    segments.pop();
  }
  if (segments.at(-1) === "index") {
    segments.pop();
  }
  return `/${segments.join("/")}`;
}

export interface RouteDefinition {
  pattern: string;
  file: string;
  kind: "page";
  markdown?: boolean;
}

export interface RouteManifest {
  routes: RouteDefinition[];
  layouts: { pattern: string; file: string }[];
  appFile: string | null;
  notfoundFile: string | null;
  errorFile: string | null;
  middlewareFiles: string[];
}

export function buildRouteManifest(files: string[]): RouteManifest {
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
        `routes/api is no longer supported: ${file} — move API routes to the endpoints directory as endpoint() declarations from @kamski-js/backend`,
      );
    }
    if (classified.kind === "page") {
      const { pattern } = classified;
      const existing = seenPatterns.get(pattern);
      if (existing !== undefined) {
        throw new Error(`duplicate route pattern ${pattern}: ${existing} and ${file}`);
      }
      seenPatterns.set(pattern, file);
      const markdown = file.endsWith(".md");
      if (markdown && pattern.includes("[")) {
        throw new Error(`markdown routes cannot be dynamic: ${file} (${pattern})`);
      }
      const route: RouteDefinition = { file, kind: "page", pattern };
      routes.push(markdown ? { ...route, markdown: true } : route);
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

export interface LayoutProps<Locale extends string = string> {
  children?: ComponentChildren;
  locale: Locale;
  pathname: string;
  params: Record<string, string>;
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
  params: Record<string, string>;
}

export interface PageMeta {
  description?: string;
  image?: string;
}

export type RenderMode = "ssg" | "ssr";

export type PageTitle<Props = Record<string, unknown>> = string | ((props: Props) => string);

export type PageMetaDeclaration<Props = Record<string, unknown>> =
  | PageMeta
  | ((props: Props) => PageMeta | undefined);

export interface RouteModule {
  default: ComponentType<Record<string, unknown>>;
  getStaticPaths?: StaticPathsFunction;
  load?: LoadFunction;
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  mode?: RenderMode;
  title?: PageTitle;
  meta?: PageMetaDeclaration;
  data?: Record<string, unknown>;
}

export interface RouteModuleInput<Ctx = unknown, Locale extends string = never> {
  default: ComponentType<never>;
  getStaticPaths?: StaticPathsFunction<Ctx, Locale>;
  load?: LoadFunction<Ctx, Locale>;
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  mode?: RenderMode;
  title?: PageTitle<never>;
  meta?: PageMetaDeclaration<never>;
  data?: object;
}

export function routeModule<Ctx = unknown>(input: RouteModuleInput<Ctx>): RouteModule {
  return input as unknown as RouteModule;
}

export function assertRouteModuleDeclarations(
  pattern: string,
  mod: RouteModule & { prerender?: unknown },
): void {
  if (mod.prerender !== undefined) {
    throw new Error(
      `page ${pattern} exports prerender, which is no longer supported: declare mode ("ssg" or "ssr") instead`,
    );
  }
  assertRouteModuleKinds(pattern, mod);
  const declaredMode: unknown = mod.mode;
  if (declaredMode !== undefined && declaredMode !== "ssg" && declaredMode !== "ssr") {
    throw new TypeError(`page ${pattern} must declare mode as "ssg" or "ssr"`);
  }
  if ((pattern === "/404" || pattern === "/500") && mod.mode === "ssr") {
    throw new Error(
      `page ${pattern} must not declare mode "ssr": error pages are always rendered through the static path`,
    );
  }
  if (mod.load !== undefined && mod.mode === undefined) {
    throw new Error(
      `page ${pattern} has a load function but no mode declaration: declare mode ("ssg" or "ssr") so it is explicit when load runs`,
    );
  }
  if (mod.mode === "ssr" && mod.getStaticPaths !== undefined) {
    throw new Error(
      `page ${pattern} exports getStaticPaths but declares mode "ssr": getStaticPaths only applies to "ssg" pages`,
    );
  }
  if (mod.mode !== "ssr" && mod.cache !== undefined) {
    throw new Error(
      `page ${pattern} declares cache but is not an "ssr" page: cache only applies to "ssr" pages`,
    );
  }
}

function assertObjectField(pattern: string, name: string, value: unknown): void {
  if (value !== undefined && !isRecord(value)) {
    throw new TypeError(`page ${pattern} must declare ${name} as an object`);
  }
}

export function assertPageMeta(value: unknown, context: string, suffix = ""): PageMeta {
  if (!isRecord(value)) {
    throw new TypeError(`${context} meta must be an object${suffix}`);
  }
  const meta: PageMeta = {};
  for (const [key, field] of Object.entries(value)) {
    if (key !== "description" && key !== "image") {
      throw new TypeError(`${context} unknown meta field "${key}"${suffix}`);
    }
    if (field !== undefined && typeof field !== "string") {
      throw new TypeError(`${context} meta.${key} must be a string${suffix}`);
    }
    if (field !== undefined && key === "description") {
      meta.description = field;
    } else if (field !== undefined) {
      meta.image = field;
    }
  }
  return meta;
}

function assertRouteModuleKinds(pattern: string, mod: RouteModule): void {
  if (typeof mod.default !== "function") {
    throw new TypeError(`page ${pattern} must default-export a component function`);
  }
  if (mod.load !== undefined && typeof mod.load !== "function") {
    throw new TypeError(`page ${pattern} must export load as a function`);
  }
  if (mod.getStaticPaths !== undefined && typeof mod.getStaticPaths !== "function") {
    throw new TypeError(`page ${pattern} must export getStaticPaths as a function`);
  }
  if (mod.streaming !== undefined && typeof mod.streaming !== "boolean") {
    throw new TypeError(`page ${pattern} must declare streaming as a boolean`);
  }
  if (mod.title !== undefined && typeof mod.title !== "string" && typeof mod.title !== "function") {
    throw new TypeError(`page ${pattern} must declare title as a string or a function of props`);
  }
  const meta: unknown = mod.meta;
  if (meta !== undefined && typeof meta !== "function") {
    assertPageMeta(meta, `page ${pattern}:`);
  }
  assertObjectField(pattern, "data", mod.data);
  assertObjectField(pattern, "cache", mod.cache);
}

function assertStaticParam(name: string, value: string, pattern: string): void {
  if (
    value === "" ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0")
  ) {
    throw new TypeError(`static param ${name} for ${pattern} must be a single safe path segment`);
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
    const concreteParams: Record<string, string> = {};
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
        concreteParams[name] = value.join("/");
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
