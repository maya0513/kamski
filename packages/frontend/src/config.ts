/**
 * プロジェクト設定：アプリルートの kamski.config.ts。
 *
 * 習った相手：Sol（sol.config.ts が素のオブジェクトを default
 * export する）と Astro（プロジェクトに設定ファイル1本）。すべてを
 * vite.config.ts に畳まず専用の kamski.config.ts にするようユーザー
 * が求めた。Vite+ 側の dev/build ツール設定は vite.config.ts が持つ。
 */
export interface KamskiConfig {
  routesDir: string;
  islandsDir: string;
  outDir: string;
  publicDir: string;
  /** バックエンドのエンドポイント宣言（endpoint()）を置くディレクトリ。 */
  endpointsDir: string;
  /** RSS フィード宣言（feed()）を置くディレクトリ。 */
  feedsDir: string;
  /** 最適化画像の元ファイルを置くディレクトリ。 */
  imagesDir: string;
  /** サーバ設定ファイル（createCtx を export するモジュール）のパス。 */
  serverFile: string;
  title: string;
  lang: string;
  /**
   * サイトの基底 URL（絶対 URL）。設定すると、ビルド時に
   * sitemap.xml を生成する（対象はプリレンダリングされたパス）。
   * 末尾のスラッシュは解決時に取り除く。
   */
  site?: string;
  /**
   * 画像最適化の設定。widths は変種の幅（px、正の整数）、quality は
   * WebP／JPEG のエンコード品質（1〜100）、transformer は変換器
   * モジュールへのアプリ相対パス（既定の WASM 変換器を差し替える）。
   */
  images?: { widths?: number[]; quality?: number; transformer?: string };
  /**
   * CSR ナビゲーション（HTML 差し替え型の画面遷移）を有効にする。
   * 既定は無効（通常の画面遷移）。有効にすると、クライアントの
   * loader がリンククリックを横取りして本文を差し替える。
   */
  clientNavigation?: boolean;
  /**
   * OpenAPI 文書の生成を有効にする（宣言がある場合だけ意味を持つ）。
   * ビルド時に、エンドポイント宣言から生成した文書を outDir へ
   * 書き出す。file は出力先（outDir 相対、既定は "openapi.json"）。
   */
  openapi?: { title: string; version: string; file?: string };
}

export const DEFAULT_CONFIG: KamskiConfig = {
  endpointsDir: "endpoints",
  feedsDir: "feeds",
  imagesDir: "images",
  islandsDir: "islands",
  lang: "en",
  outDir: "dist",
  publicDir: "public",
  routesDir: "routes",
  serverFile: "kamski.server.ts",
  title: "kamski app",
};

export function defineConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  return resolveConfig(partial);
}

function assertRelativePath(label: string, value: string): void {
  if (value.length === 0) {
    throw new Error(`kamski config: ${label} must not be empty`);
  }
  if (value.startsWith("/")) {
    throw new Error(`kamski config: ${label} must be a relative path: ${value}`);
  }
  // ".." の節を含む相対パスはアプリのルートの外を指すため、相対で
  // あっても受け付けない（各ディレクトリ設定はルート配下が前提）。
  if (value.split("/").includes("..")) {
    throw new Error(`kamski config: ${label} must not contain ".." segments: ${value}`);
  }
}

function parseSiteUrl(site: string): URL {
  try {
    return new URL(site);
  } catch {
    throw new Error(`kamski config: site must be an absolute URL: ${site}`);
  }
}

function normalizeSite(site: string): string {
  const url = parseSiteUrl(site);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`kamski config: site must be an http(s) URL: ${site}`);
  }
  return site.replace(/\/+$/u, "");
}

function validateImages(images: NonNullable<KamskiConfig["images"]>): void {
  for (const width of images.widths ?? []) {
    if (!Number.isInteger(width) || width <= 0) {
      throw new Error(`kamski config: images.widths must be positive integers: ${width}`);
    }
  }
  if (images.quality !== undefined) {
    const { quality } = images;
    if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
      throw new Error(`kamski config: images.quality must be an integer from 1 to 100: ${quality}`);
    }
  }
  if (images.transformer !== undefined) {
    const { transformer } = images;
    if (transformer.length === 0 || transformer.startsWith("/")) {
      throw new Error(`kamski config: images.transformer must be a relative path: ${transformer}`);
    }
  }
}

function validateOpenApi(openapi: NonNullable<KamskiConfig["openapi"]>): void {
  if (openapi.title.length === 0) {
    throw new Error("kamski config: openapi.title must not be empty");
  }
  if (openapi.version.length === 0) {
    throw new Error("kamski config: openapi.version must not be empty");
  }
  const file = openapi.file ?? "openapi.json";
  if (file.length === 0 || file.startsWith("/")) {
    throw new Error(`kamski config: openapi.file must be a relative path: ${file}`);
  }
}

export function resolveConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  const merged: KamskiConfig = { ...DEFAULT_CONFIG, ...partial };
  for (const key of [
    "routesDir",
    "islandsDir",
    "outDir",
    "publicDir",
    "endpointsDir",
    "feedsDir",
    "imagesDir",
  ] as const) {
    assertRelativePath(key, merged[key]);
  }
  assertRelativePath("serverFile", merged.serverFile);
  if (merged.site !== undefined) {
    merged.site = normalizeSite(merged.site);
  }
  if (merged.images !== undefined) {
    validateImages(merged.images);
  }
  if (merged.openapi !== undefined) {
    validateOpenApi(merged.openapi);
  }
  return merged;
}
