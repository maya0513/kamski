/**
 * ルート manifest：routes/ のファイル一覧をルート定義に変える。
 *
 * 習った相手：Fresh（routes/ の規約、_app / _layout / _middleware の
 * 特殊ファイル、api ルート）と Astro（動的ルートをビルド時に展開する
 * getStaticPaths）。
 */
import { comparePatterns } from "./router.ts";
import type { ComponentType } from "preact";

export type RouteFileKind =
  | "page"
  | "api"
  | "layout"
  | "app"
  | "middleware"
  | "notfound"
  | "ignored";

export interface ClassifiedRouteFile {
  kind: RouteFileKind;
  /** ルートパターン。URL に対応しない種別では ""。 */
  pattern: string;
}

const PAGE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];

export function classifyRouteFile(relPath: string): ClassifiedRouteFile {
  const normalized = relPath.replaceAll("\\", "/"),
    base = normalized.slice(normalized.lastIndexOf("/") + 1);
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
  const pattern = patternFor(normalized, false),
    kind: RouteFileKind = normalized.startsWith("api/") ? "api" : "page";
  return { kind, pattern };
}

function patternFor(relPath: string, layout: boolean): string {
  let noExt = relPath;
  for (const ext of PAGE_EXTENSIONS) {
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
  kind: "page" | "api";
}

export interface RouteManifest {
  routes: RouteDefinition[];
  layouts: { pattern: string; file: string }[];
  appFile: string | null;
  notfoundFile: string | null;
  middlewareFiles: string[];
}

export function buildRouteManifest(files: string[]): RouteManifest {
  const routes: RouteDefinition[] = [],
    layouts: { pattern: string; file: string }[] = [],
    middlewareFiles: string[] = [];
  let appFile: string | null = null;
  let notfoundFile: string | null = null;
  const seenPatterns = new Map<string, string>();
  for (const file of files) {
    const classified = classifyRouteFile(file);
    if (classified.kind === "page" || classified.kind === "api") {
      const { pattern } = classified;
      const existing = seenPatterns.get(`${classified.kind}:${pattern}`);
      if (existing !== undefined) {
        throw new Error(`duplicate route pattern ${pattern}: ${existing} and ${file}`);
      }
      seenPatterns.set(`${classified.kind}:${pattern}`, file);
      routes.push({ pattern, file, kind: classified.kind });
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
    }
  }
  const sortedRoutes = routes.toSorted((a, b) => comparePatterns(a.pattern, b.pattern));
  const sortedLayouts = layouts.toSorted((a, b) => a.pattern.length - b.pattern.length);
  const sortedMiddleware = middlewareFiles.toSorted();
  return {
    routes: sortedRoutes,
    layouts: sortedLayouts,
    appFile,
    notfoundFile,
    middlewareFiles: sortedMiddleware,
  };
}

/** GetStaticPaths が返す1件分（Astro 本家の形）。 */
export interface StaticPath {
  params: Record<string, string | string[]>;
  props?: Record<string, unknown>;
}

export interface ExpandedPath {
  path: string;
  params: Record<string, string>;
  props: Record<string, unknown>;
}

/**
 * ルートモジュールの契約。default export がページコンポーネントで、
 * getStaticPaths / prerender / title は任意の名前付き export。
 * データの出所は getStaticPaths の props に一本化されている
 * （再選択 #5：handler は廃止）。
 */
export interface RouteModule {
  default: ComponentType<Record<string, unknown>>;
  getStaticPaths?(): StaticPath[] | Promise<StaticPath[]>;
  prerender?: boolean;
  title?: string;
}

/**
 * 動的パターンを具体的なパスに展開する（Astro の getStaticPaths
 * 契約）。rest パラメータはセグメントの配列を取る。`params` は
 * フレームワークの予約キーなので、props に同名キーがあれば弾く
 * （再選択 #6）。
 */
export function expandStaticPaths(pattern: string, entries: StaticPath[]): ExpandedPath[] {
  return entries.map((entry) => {
    const { params } = entry;
    const props = entry.props ?? {};
    if ("params" in props) {
      throw new Error(`props must not contain the reserved key "params" (${pattern})`);
    }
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
        concreteParams[name] = value;
        out.push(encodeURIComponent(value));
      } else {
        out.push(segment);
      }
    }
    return { path: `/${out.join("/")}`, params: concreteParams, props };
  });
}
