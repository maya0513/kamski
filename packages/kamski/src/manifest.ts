/**
 * ルート manifest：routes/ のファイル一覧をルート定義に変える。
 *
 * 習った相手：Fresh（routes/ の規約、_app / _layout / _middleware の
 * 特殊ファイル、api ルート）と Astro（動的ルートをビルド時に展開する
 * getStaticPaths）。
 */
import { comparePatterns } from "./router.ts";
import type { ComponentChildren, ComponentType } from "preact";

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
  kind: "page" | "api";
  /** Markdown ページ（.md）かどうか。生成エントリでの合成方法が変わる。 */
  markdown?: boolean;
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
      const markdown = classified.kind === "page" && file.endsWith(".md");
      if (markdown && pattern.includes("[")) {
        throw new Error(`markdown routes cannot be dynamic: ${file} (${pattern})`);
      }
      const route = { pattern, file, kind: classified.kind };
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

/**
 * _layout コンポーネントの props。包む内容は children で受け
 * （_app と同じ合成規約）、ページと同じく params を受け取る。
 * ページが <Slot name="..."> で提供した断片は slots に、ページの
 * データ（Markdown では frontmatter 全体）は data に入る。
 * layout 独自のデータ取得フックは持たない。
 */
export interface LayoutProps {
  children?: ComponentChildren;
  params: Record<string, string>;
  slots: Record<string, ComponentChildren>;
  data?: Record<string, unknown> | undefined;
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
/**
 * ページの head メタ情報（title と並ぶ任意の名前付き export）。
 * 出すタグは固定対応だけであり、自動生成はしない：description は
 * meta description と og:description に、image は og:image に、
 * og:title は title から出る。
 */
export interface PageMeta {
  description?: string;
  image?: string;
}

export interface RouteModule {
  default: ComponentType<Record<string, unknown>>;
  getStaticPaths?(): StaticPath[] | Promise<StaticPath[]>;
  prerender?: boolean;
  title?: string;
  meta?: PageMeta;
  /** ページのデータ。layout が props.data で受け取る（Markdown では frontmatter）。 */
  data?: Record<string, unknown>;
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

export { layoutPatternsFor } from "./router.ts";

/** API ルートの GET が受け取る文脈。 */
export interface ApiContext {
  params: Record<string, string>;
  request: Request;
}

/**
 * API ルートモジュールの契約。静的ビルドで実行されるのは GET だけで、
 * Web 標準の Response を返す。他のメソッドの export は将来のサーバ
 * 層のためのもので、静的ビルドでは実行されず報告される。
 * getStaticPaths はページと同じ契約で、動的パターンを展開する。
 */
export interface ApiModule {
  GET?(context: ApiContext): Promise<Response> | Response;
  getStaticPaths?(): StaticPath[] | Promise<StaticPath[]>;
  prerender?: boolean;
  /** 他の HTTP メソッドの export もありうる。静的ビルドでは実行されない。 */
  [key: string]: unknown;
}

/** 静的実行された api エンドポイント1件分の出力。 */
export interface ApiEndpoint {
  path: string;
  contentType: string | null;
  body: Uint8Array;
}

/** API ルート1件分の静的実行結果。 */
export interface ApiExecution {
  pattern: string;
  /** 丸ごとスキップされたかどうか（prerender = false）。 */
  skipped: boolean;
  endpoints: ApiEndpoint[];
  /** 静的出力に反映できなかったもの、実行しなかったものの報告。 */
  notes: string[];
}

const API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

function hasGetExport(mod: ApiModule): mod is ApiModule & Required<Pick<ApiModule, "GET">> {
  return mod.GET !== undefined;
}

/**
 * API ルートを静的に実行する。GET をビルド時に呼び、Response の
 * body と Content-Type だけを出力に反映する。status と他の
 * headers は静的ファイルでは表せないため、無視したことを notes で
 * 報告する。Request は具体パスから作り、意味を持つのは URL だけ
 * である。
 */
function apiPreamble(mod: ApiModule, pattern: string): { notes: string[] } | { skipped: true } {
  if (mod.prerender === false) {
    return { skipped: true };
  }
  const exportedMethods = API_METHODS.filter(
    (name) => typeof Reflect.get(mod, name) === "function",
  );
  if (!hasGetExport(mod)) {
    return {
      notes: [
        `api ${pattern}: no GET export; nothing was built (exported methods: ${exportedMethods.join(", ") || "none"})`,
      ],
    };
  }
  return {
    notes: exportedMethods
      .filter((name) => name !== "GET")
      .map((name) => `api ${pattern}: ${name} is not executed in a static build`),
  };
}

async function executeApiPath(
  mod: ApiModule & Required<Pick<ApiModule, "GET">>,
  pattern: string,
  concrete: { params: Record<string, string>; path: string },
): Promise<{ endpoint: ApiEndpoint; notes: string[] }> {
  const { params, path } = concrete;
  const notes: string[] = [],
    response = await mod.GET({
      params,
      request: new Request(new URL(path, "http://localhost")),
    });
  if (!(response instanceof Response)) {
    throw new TypeError(`api route ${pattern} (${path}): GET must return a Response`);
  }
  if (response.status !== 200) {
    notes.push(
      `api ${path}: status ${response.status} cannot be represented in static output and was ignored`,
    );
  }
  for (const name of response.headers.keys()) {
    if (name !== "content-type") {
      notes.push(
        `api ${path}: header ${name} cannot be represented in static output and was ignored`,
      );
    }
  }
  const endpoint: ApiEndpoint = {
    body: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get("content-type"),
    path,
  };
  return { endpoint, notes };
}

export async function executeApiRoute(mod: ApiModule, pattern: string): Promise<ApiExecution> {
  const preamble = apiPreamble(mod, pattern);
  if ("skipped" in preamble) {
    return { endpoints: [], notes: [], pattern, skipped: true };
  }
  if (!hasGetExport(mod)) {
    return { endpoints: [], notes: preamble.notes, pattern, skipped: false };
  }
  let expanded: ExpandedPath[] = [{ params: {}, path: pattern, props: {} }];
  if (pattern.includes("[")) {
    if (mod.getStaticPaths === undefined) {
      throw new Error(`dynamic route ${pattern} must export getStaticPaths`);
    }
    expanded = expandStaticPaths(pattern, await mod.getStaticPaths());
  }
  const perPath = await Promise.all(
    expanded.map(async ({ params, path }) => {
      const result = await executeApiPath(mod, pattern, { params, path });
      return result;
    }),
  );
  const notes = [...preamble.notes];
  for (const { notes: pathNotes } of perPath) {
    notes.push(...pathNotes);
  }
  return {
    endpoints: perPath.map(({ endpoint }) => endpoint),
    notes,
    pattern,
    skipped: false,
  };
}

/**
 * 1つの具体パスについてだけ API ルートを実行する（dev サーバ用）。
 * 契約と報告は executeApiRoute と同一で、getStaticPaths による
 * 展開をせず、渡された params で GET を1回だけ呼ぶ。
 */
export async function executeApiRouteAt(
  mod: ApiModule,
  pattern: string,
  concrete: { params: Record<string, string>; path: string },
): Promise<ApiExecution> {
  const preamble = apiPreamble(mod, pattern);
  if ("skipped" in preamble) {
    return { endpoints: [], notes: [], pattern, skipped: true };
  }
  if (!hasGetExport(mod)) {
    return { endpoints: [], notes: preamble.notes, pattern, skipped: false };
  }
  const { endpoint, notes } = await executeApiPath(mod, pattern, concrete);
  return { endpoints: [endpoint], notes: [...preamble.notes, ...notes], pattern, skipped: false };
}
