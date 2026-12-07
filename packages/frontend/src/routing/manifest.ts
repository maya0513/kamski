/**
 * ルート manifest：routes/ のファイル一覧をルート定義に変える。
 *
 * 習った相手：Fresh（routes/ の規約、_app / _layout / _middleware の
 * 特殊ファイル）と Astro（動的ルートをビルド時に展開する
 * getStaticPaths）。API は routes/ ではなくバックエンドのエンド
 * ポイント宣言（endpoints/）に一本化したため、routes/api/ が残って
 * いたら移行を案内するエラーで止める（黙ってページ扱いはしない）。
 */
import type { LoadFunction, PageCacheDeclaration } from "./load.ts";
import { comparePatterns } from "./router.ts";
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
  /** Markdown ページ（.md）かどうか。生成エントリでの合成方法が変わる。 */
  markdown?: boolean;
}

export interface RouteManifest {
  routes: RouteDefinition[];
  layouts: { pattern: string; file: string }[];
  appFile: string | null;
  notfoundFile: string | null;
  /** _500 ページ（例外時のカスタム 500）。無ければ null。 */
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
      // 旧 routes/api は実行しない。移行先を案内して明示的に止める。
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
  const sortedRoutes = routes.toSorted((a, b) => comparePatterns(a.pattern, b.pattern));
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

/** GetStaticPaths が返す1件分。担当はパスの列挙だけであり、データ（props）は持たない。 */
export interface StaticPath {
  params: Record<string, string | string[]>;
}

export interface ExpandedPath {
  path: string;
  params: Record<string, string>;
}

/**
 * ルートモジュールの契約。default export がページコンポーネントで、
 * getStaticPaths / prerender / title は任意の名前付き export。
 * データの出所は load の返した props に一本化されている。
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
  /** サーバ側でのみ実行されるデータ取得。返した props がページの入力になる。 */
  load?: LoadFunction;
  /** Load ページの明示キャッシュの宣言。prerender = false のページだけに効く。 */
  cache?: PageCacheDeclaration;
  /**
   * ストリーミング SSR のオプトイン。prerender = false の実行時
   * ページでのみ意味を持ち、AsyncBoundary の解決を待たずに
   * 外側から流す。静的ビルドでは常に解決済み HTML になる。
   */
  streaming?: boolean;
  prerender?: boolean;
  title?: string;
  meta?: PageMeta;
  /** ページのデータ。layout が props.data で受け取る（Markdown では frontmatter）。 */
  data?: Record<string, unknown>;
}

/**
 * 動的パターンを具体的なパスに展開する（Astro の getStaticPaths
 * 契約から、データの供給を除いたもの）。rest パラメータはセグメント
 * の配列を取る。props を返す書き方は廃止したため、含まれていたら
 * load への移行を案内して落とす。
 */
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
    return { params: concreteParams, path: `/${out.join("/")}` };
  });
}

export { assertNoEndpointConflicts, layoutPatternsFor, patternsOverlap } from "./router.ts";
