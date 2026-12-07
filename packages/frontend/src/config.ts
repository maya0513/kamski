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
  /** サーバ設定ファイル（createCtx を export するモジュール）のパス。 */
  serverFile: string;
  title: string;
  lang: string;
  /**
   * CSR ナビゲーション（HTML 差し替え型の画面遷移）を有効にする。
   * 既定は無効（通常の画面遷移）。有効にすると、クライアントの
   * loader がリンククリックを横取りして本文を差し替える。
   */
  clientNavigation?: boolean;
}

export const DEFAULT_CONFIG: KamskiConfig = {
  endpointsDir: "endpoints",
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

export function resolveConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  const merged: KamskiConfig = { ...DEFAULT_CONFIG, ...partial };
  for (const key of ["routesDir", "islandsDir", "outDir", "publicDir", "endpointsDir"] as const) {
    if (merged[key].length === 0) {
      throw new Error(`kamski config: ${key} must not be empty`);
    }
    if (merged[key].startsWith("/")) {
      throw new Error(`kamski config: ${key} must be a relative path: ${merged[key]}`);
    }
  }
  if (merged.serverFile.length === 0) {
    throw new Error("kamski config: serverFile must not be empty");
  }
  if (merged.serverFile.startsWith("/")) {
    throw new Error(`kamski config: serverFile must be a relative path: ${merged.serverFile}`);
  }
  return merged;
}
