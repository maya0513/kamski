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
  title: string;
  lang: string;
}

export const DEFAULT_CONFIG: KamskiConfig = {
  islandsDir: "islands",
  lang: "en",
  outDir: "dist",
  publicDir: "public",
  routesDir: "routes",
  title: "kamski app",
};

export function defineConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  return resolveConfig(partial);
}

export function resolveConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  const merged: KamskiConfig = { ...DEFAULT_CONFIG, ...partial };
  for (const key of ["routesDir", "islandsDir", "outDir", "publicDir"] as const) {
    if (merged[key].length === 0) {
      throw new Error(`kamski config: ${key} must not be empty`);
    }
    if (merged[key].startsWith("/")) {
      throw new Error(`kamski config: ${key} must be a relative path: ${merged[key]}`);
    }
  }
  return merged;
}
