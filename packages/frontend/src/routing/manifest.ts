import { firstCodePoint, lastPathSegment } from "../escape.ts";
import {
  addPageRoute,
  patternFor,
  type ManifestI18n,
  type RouteDefinition,
} from "./manifest-pages.ts";
import type { StaticPath } from "./page-declaration.ts";
import { sortByPattern } from "./router.ts";

export {
  routeModule,
  type LayoutProps,
  type RouteModule,
  type StaticPath,
} from "./page-declaration.ts";
export { assertLayoutDeclaration, assertRouteModuleDeclarations } from "./page-validation.ts";
export type { RouteDefinition } from "./manifest-pages.ts";

export type RouteFileKind =
  | "api"
  | "app"
  | "error"
  | "ignored"
  | "layout"
  | "middleware"
  | "notfound"
  | "page";

export interface ClassifiedRouteFile {
  kind: RouteFileKind;
  pattern: string;
}

const COMPONENT_EXTENSION = /\.(?:tsx|ts|jsx|js)$/u;

export function classifyRouteFile(file: string): ClassifiedRouteFile {
  const normalized = file.replaceAll("\\", "/"),
    segments = normalized.split("/").filter((segment) => segment !== ""),
    joined = segments.join("/"),
    base = lastPathSegment(joined);
  if (base.endsWith(".md")) {
    if (segments[0] === "api" || base.startsWith("_")) {
      return { kind: "ignored", pattern: "" };
    }
    return { kind: "page", pattern: patternFor(joined, true) };
  }
  if (!COMPONENT_EXTENSION.test(base)) {
    return { kind: "ignored", pattern: "" };
  }
  const stem = base.replace(COMPONENT_EXTENSION, "");
  if (stem === "_app") {
    return { kind: "app", pattern: "" };
  }
  if (stem === "_middleware") {
    return { kind: "middleware", pattern: "" };
  }
  if (stem === "_500") {
    return { kind: "error", pattern: "" };
  }
  if (stem === "_404") {
    return { kind: "notfound", pattern: "" };
  }
  if (stem === "_layout") {
    const dir = segments.slice(0, -1);
    return { kind: "layout", pattern: dir.length === 0 ? "/" : `/${dir.join("/")}` };
  }
  if (stem.startsWith("_")) {
    return { kind: "ignored", pattern: "" };
  }
  if (segments[0] === "api" && segments.length > 1) {
    return { kind: "api", pattern: patternFor(joined, false) };
  }
  return { kind: "page", pattern: patternFor(joined, false) };
}

export interface LayoutDefinition {
  file: string;
  pattern: string;
}

export interface RouteManifest {
  appFile: string | null;
  errorFile: string | null;
  layouts: LayoutDefinition[];
  middlewareFiles: string[];
  notfoundFile: string | null;
  routes: RouteDefinition[];
}

export function buildRouteManifest(files: readonly string[], i18n?: ManifestI18n): RouteManifest {
  const routes: RouteDefinition[] = [],
    layouts: LayoutDefinition[] = [],
    middlewareFiles: string[] = [],
    seenPatterns = new Map<string, string>();
  let appFile: string | null = null,
    errorFile: string | null = null,
    notfoundFile: string | null = null;
  for (const file of files) {
    if (file.replaceAll("\\", "/").toLowerCase().endsWith(".mdx")) {
      throw new Error(
        `MDX pages are not supported: ${file}: rename it to .md for a markdown page or write it as a .tsx page`,
      );
    }
    const classified = classifyRouteFile(file);
    if (classified.kind === "page") {
      addPageRoute({ classifiedPattern: classified.pattern, file, i18n, routes, seenPatterns });
    } else if (classified.kind === "api") {
      throw new Error(
        `routes/api is no longer supported: ${file}: move API routes to the endpoints directory`,
      );
    } else if (classified.kind === "app") {
      if (appFile !== null) {
        throw new Error(`multiple _app files: ${appFile} and ${file}`);
      }
      appFile = file;
    } else if (classified.kind === "error") {
      if (errorFile !== null) {
        throw new Error(`multiple _500 files: ${errorFile} and ${file}`);
      }
      errorFile = file;
    } else if (classified.kind === "notfound") {
      if (notfoundFile !== null) {
        throw new Error(`multiple _404 files: ${notfoundFile} and ${file}`);
      }
      notfoundFile = file;
    } else if (classified.kind === "layout") {
      layouts.push({ file, pattern: classified.pattern });
    } else if (classified.kind === "middleware") {
      middlewareFiles.push(file);
    }
  }
  layouts.sort((a, b) => {
    const depth = a.pattern.split("/").length - b.pattern.split("/").length;
    return depth === 0 ? a.pattern.localeCompare(b.pattern) : depth;
  });
  return {
    appFile,
    errorFile,
    layouts,
    middlewareFiles,
    notfoundFile,
    routes: sortByPattern(routes),
  };
}

export interface ExpandedPath {
  params: Record<string, string | string[]>;
  path: string;
}

const PARAM_SEGMENT = /^\[(?<rest>\.\.\.)?(?<name>[A-Za-z_][A-Za-z0-9_]*)\]$/u;
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = firstCodePoint(char);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
}

function assertSafeSegment(pattern: string, name: string, value: string): void {
  if (value === "" || value === "." || value === ".." || value.includes("/") || hasControl(value)) {
    throw new Error(
      `getStaticPaths for ${pattern} must supply param ${name} as a safe path segment: ${JSON.stringify(value)}`,
    );
  }
}

function defineParam(
  params: Record<string, string | string[]>,
  name: string,
  value: string | string[],
): void {
  Object.defineProperty(params, name, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

function expandSegment(args: {
  entry: StaticPath;
  params: Record<string, string | string[]>;
  pattern: string;
  segment: string;
}): string[] {
  const { entry, params, pattern, segment } = args,
    match = PARAM_SEGMENT.exec(segment);
  if (match?.groups?.name === undefined) {
    return [segment];
  }
  const { name } = match.groups,
    value = entry.params[name];
  if (value === undefined) {
    throw new Error(`getStaticPaths for ${pattern} is missing param ${name}`);
  }
  if (match.groups.rest === undefined) {
    if (typeof value !== "string") {
      throw new TypeError(`getStaticPaths for ${pattern} param ${name} must be a string`);
    }
    assertSafeSegment(pattern, name, value);
    defineParam(params, name, value);
    return [encodeURIComponent(value)];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(
      `getStaticPaths for ${pattern} param ${name} must be an array of path segments`,
    );
  }
  const parts: string[] = [];
  for (const part of value) {
    if (typeof part !== "string") {
      throw new TypeError(
        `getStaticPaths for ${pattern} param ${name} must be an array of path segments`,
      );
    }
    assertSafeSegment(pattern, name, part);
    parts.push(encodeURIComponent(part));
  }
  defineParam(params, name, [...value]);
  return parts;
}

export function expandStaticPaths(pattern: string, entries: readonly StaticPath[]): ExpandedPath[] {
  const segments = pattern.split("/").filter((segment) => segment !== ""),
    expanded: ExpandedPath[] = [],
    seenPaths = new Set<string>();
  for (const entry of entries) {
    if (Object.hasOwn(entry, "props")) {
      throw new Error(
        `getStaticPaths must not return props (${pattern}): move data loading to the page's load function`,
      );
    }
    const params: Record<string, string | string[]> = {},
      parts = segments.flatMap((segment) => expandSegment({ entry, params, pattern, segment })),
      path = parts.length === 0 ? "/" : `/${parts.join("/")}`;
    if (seenPaths.has(path)) {
      throw new Error(`getStaticPaths for ${pattern} expands to ${path} more than once`);
    }
    seenPaths.add(path);
    expanded.push({ params, path });
  }
  return expanded;
}

export function layoutPatternsFor(layouts: readonly string[], pathname: string): string[] {
  return layouts
    .filter((layout) => layout === "/" || pathname === layout || pathname.startsWith(`${layout}/`))
    .toSorted((a, b) => {
      const depth = a.split("/").length - b.split("/").length;
      return depth === 0 ? a.localeCompare(b) : depth;
    });
}
