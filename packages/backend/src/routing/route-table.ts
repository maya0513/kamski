/**
 * ディスパッチ表の組み立て（純粋な部分）：発見した宣言から、重複と
 * アクセス宣言を検査し、dispatcher がそのまま使える表を作る。
 * Node の API には一切触れない。生成エントリ（Node でも Workers
 * でも動く）へ束ねられるのはこのモジュールであり、ディレクトリの
 * 走査やファイルへの書き出し（build.ts）はビルド時に Node でだけ
 * 動く。実行時の核に Node 依存を持ち込まないための分割である。
 */
import { route, type RouteEntry } from "../endpoints/dispatch.ts";
import type { Endpoint } from "../endpoints/endpoint.ts";
import type { Segment } from "./path.ts";

/** 発見されたエンドポイントと、その置き場（相対パス）。 */
export interface DiscoveredEndpoint {
  endpoint: Endpoint;
  file: string;
}

/** ディスパッチ表の1行分のデータ（宣言から写したもの）。 */
export interface RouteTableEntry {
  method: string;
  path: string;
  segments: Segment[];
  auth: "public" | "required";
  file: string;
}

function signatureSegment(segment: Segment): string {
  if (segment.kind === "static") {
    return `=${segment.value}`;
  }
  // Rest はパラメータと署名を分ける：/files/[id] と /files/[...rest] は
  // 別の宣言であり、重複として落としてはいけない。
  return segment.kind === "rest" ? "*" : ":";
}

function signatureOf(entry: RouteTableEntry): string {
  return `${entry.method} ${entry.segments.map((segment) => signatureSegment(segment)).join("/")}`;
}

function assertNoDuplicates(entries: readonly RouteTableEntry[]): void {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const signature = signatureOf(entry),
      previous = seen.get(signature);
    if (previous !== undefined) {
      throw new Error(
        `duplicate route: ${entry.method} ${entry.path} (${previous} and ${entry.file})`,
      );
    }
    seen.set(signature, entry.file);
  }
}

/**
 * アクセス宣言の検査：すべての行が "public" か "required" の
 * どちらかを明示していることを、静的な表の上で確認する。
 * 指定のないエンドポイントは既定で拒否、という規則の砦。
 */
const ACCESS_KINDS: ReadonlySet<string> = new Set(["public", "required"]);

export function assertAccessDeclared(entries: readonly RouteTableEntry[]): void {
  for (const entry of entries) {
    if (!ACCESS_KINDS.has(entry.auth)) {
      throw new Error(
        `route has no access declaration: ${entry.method} ${entry.path} (${entry.file})`,
      );
    }
  }
}

function sortSegment(segment: Segment): string {
  if (segment.kind === "static") {
    return `a:${segment.value}`;
  }
  return segment.kind === "param" ? "b:" : "c:";
}

/** 具体度の並び替えのキー：静的 > パラメータ > rest（本体 router と同じ順序）。 */
function sortKey(entry: RouteTableEntry): string {
  const segments = entry.segments.map((segment) => sortSegment(segment)).join("/");
  return `${segments}|${entry.method}|${entry.path}|${entry.file}`;
}

/** 発見した宣言から表のデータを作る。重複は落とし、並び替える。 */
export function routeTableData(discovered: readonly DiscoveredEndpoint[]): RouteTableEntry[] {
  for (const found of discovered) {
    // 定義時検査（endpoint）と同じ規則を表側でも確認する：
    // アクセスが required なのに requires が空の宣言は、既定拒否の穴として落とす。
    if (found.endpoint.access.kind === "required" && found.endpoint.access.requires.length === 0) {
      throw new Error(
        `route declares auth with an empty requires list: ${found.endpoint.method} ${found.endpoint.path} (${found.file})`,
      );
    }
  }
  const entries: RouteTableEntry[] = discovered.map((found) => ({
    auth: found.endpoint.access.kind,
    file: found.file,
    method: found.endpoint.method,
    path: found.endpoint.path,
    segments: [...found.endpoint.segments],
  }));
  assertNoDuplicates(entries);
  // キーにはファイル名まで含まれるため、同点は起きない（重複は先に落とす）。
  return entries.toSorted((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
}

/**
 * 発見した宣言から、dispatcher がそのまま使える表（RouteEntry の列）を
 * 組み立てる。重複検査とアクセス宣言の検査は routeTableData と
 * assertAccessDeclared に委ね、並び順もそちらに合わせる。本体 kamski の
 * 生成エントリが、表モジュールをファイルとして経由せずにアプリへ
 * 束ねるために使う（routeTableSource はファイル生成が必要な単体利用
 * のためのもの）。
 */
export function createRouteEntries(discovered: readonly DiscoveredEndpoint[]): RouteEntry[] {
  const data = routeTableData(discovered);
  assertAccessDeclared(data);
  const byFile = new Map(discovered.map((found) => [found.file, found.endpoint]));
  return data.map((entry) =>
    route({
      auth: entry.auth,
      // 対応は必ず存在する：entry.file は discovered の file そのもの。
      endpoint: byFile.get(entry.file) as Endpoint,
      method: entry.method,
      path: entry.path,
      segments: entry.segments,
    }),
  );
}
