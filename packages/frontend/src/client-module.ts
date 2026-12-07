/**
 * 型付きクライアントの生成モジュール（.kamski/client.ts）の
 * ソース生成。宣言の表（キー・method・path）は値として埋め込み、
 * 型は宣言ファイルへの type-only import で引く（実行時には
 * 消えるため、エンドポイントのモジュールがブラウザ側へ混入
 * することはない）。呼び出しの実行時の変換は
 * @kamski-js/frontend/client の createApiClient が持つ。
 */
export function clientModuleSource(args: {
  endpoints: { key: string; method: string; path: string; absPath: string }[];
}): string {
  const lines: string[] = [
    "// kamski build が生成する型付きクライアント。手で編集しないこと。",
    'import { createApiClient, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
  ];
  for (const [i, ep] of args.endpoints.entries()) {
    lines.push(`import type endpoint${i} from ${JSON.stringify(ep.absPath)};`);
  }
  lines.push("", "export interface EndpointMap {");
  for (const [i, ep] of args.endpoints.entries()) {
    lines.push(`  ${JSON.stringify(ep.key)}: typeof endpoint${i};`);
  }
  lines.push(
    "}",
    "",
    "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    "  return createApiClient<EndpointMap>([",
    ...args.endpoints.map(
      (ep) =>
        `    { key: ${JSON.stringify(ep.key)}, method: ${JSON.stringify(ep.method)}, path: ${JSON.stringify(ep.path)} },`,
    ),
    "  ], options);",
    "}",
    "",
  );
  return lines.join("\n");
}
