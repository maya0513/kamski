/**
 * バックエンド統合の入力（build.ts から分割）：バックエンド
 * パッケージ（@kamski-js/backend）のモジュールの置き場の特定と、
 * アプリのエンドポイント宣言・サーバ設定ファイルの収集。build と
 * dev で同じ規則を使う。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { KamskiConfig } from "../config.ts";
import { scanFiles } from "./build.ts";

/**
 * バックエンドパッケージ（@kamski-js/backend）のモジュールの置き場。
 * モノレポ内（packages/backend）と、node_modules へのインストール後
 * （@kamski-js/frontend の隣）の両方の配置を探す。生成エントリは
 * ここの route-table（宣言の検証と表の組み立て）と dispatch
 * （実行時のディスパッチ）を束ねる。route-table は Node 非依存の
 * モジュールであり、ビルド時に Node で動く build（発見とファイル
 * 生成）は生成エントリへ持ち込まない。ソース（src/*.ts）があれば
 * そちらを優先し、無ければ配布物（dist/*.js）を使う。見つからな
 * ければ null。
 */
export function frameworkBackendPaths(here: string = join(import.meta.dirname, "..")): {
  dispatch: string;
  index: string;
  routeTable: string;
} | null {
  const candidates = [
    join(here, "..", "..", "backend"),
    join(here, "..", "..", "..", "@kamski-js", "backend"),
  ];
  for (const base of candidates) {
    if (existsSync(join(base, "src", "routing", "route-table.ts"))) {
      return {
        dispatch: join(base, "src", "endpoints", "dispatch.ts"),
        index: join(base, "src", "index.ts"),
        routeTable: join(base, "src", "routing", "route-table.ts"),
      };
    }
    if (existsSync(join(base, "dist", "routing", "route-table.js"))) {
      return {
        dispatch: join(base, "dist", "endpoints", "dispatch.js"),
        index: join(base, "dist", "index.js"),
        routeTable: join(base, "dist", "routing", "route-table.js"),
      };
    }
  }
  return null;
}

/**
 * アプリのバックエンド関係の入力（エンドポイント宣言ファイル、
 * サーバ設定ファイル、バックエンドモジュールの置き場）を集める。
 * エンドポイントがあるのにバックエンドが見つからない場合は、
 * 黙って外さず明示的に落とす。build と dev で同じ規則を使う。
 */
export async function collectBackendInputs(
  root: string,
  config: KamskiConfig,
  here?: string,
): Promise<{
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backend: { dispatch: string; index: string; routeTable: string } | null;
  serverFile: string | null;
}> {
  const endpointsAbsDir = join(root, config.endpointsDir),
    scanned = await scanFiles(endpointsAbsDir),
    endpointsFiles = scanned.filter((file) => file.endsWith(".ts")),
    backend = endpointsFiles.length > 0 ? frameworkBackendPaths(here) : null;
  if (endpointsFiles.length > 0 && backend === null) {
    throw new Error(
      "endpoints require @kamski-js/backend, but the backend package could not be located",
    );
  }
  const serverFilePath = join(root, config.serverFile);
  return {
    backend,
    endpointsAbsDir,
    endpointsFiles,
    serverFile: existsSync(serverFilePath) ? serverFilePath : null,
  };
}
