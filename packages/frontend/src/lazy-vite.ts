/**
 * Vite-plus の遅延読み込み。静的に読み込むと、その費用（実測で
 * 約300ms のモジュール読み込み）が、ビルドモジュールを読むすべての
 * 経路（CLI の各コマンド、アダプタの組み立て）に常時かかるため、
 * 実際にバンドルする時点まで遅らせる。読み込みは共有の Promise で
 * 一度だけ行う。
 */
import type { build as viteBuild, loadConfigFromFile as viteLoadConfig } from "vite-plus";

/** 遅延読み込みで使う vite-plus の表面（使う関数だけを型に残す）。 */
export interface ViteModule {
  build: typeof viteBuild;
  loadConfigFromFile: typeof viteLoadConfig;
}

let viteModulePromise: Promise<ViteModule> | null = null;

/** Vite-plus を読み込む（2回目以降は同じ Promise を返す）。 */
export async function loadVite(): Promise<ViteModule> {
  viteModulePromise ??= import("vite-plus");
  const loaded = await viteModulePromise;
  return loaded;
}
