/**
 * ビルド時のディスパッチ表生成。置き場（ディレクトリ）を走査して
 * 各ファイルの default export（endpoint() の宣言）を集め、宣言の
 * 内容（method / path / auth）から表のデータを生成する。配置に
 * 意味は持たせない。default export がなければ読み飛ばし、
 * エンドポイントでなければ落とす。発見は宣言ファイルのトップ
 * レベルを実行する、という仕組み上の前提がある。生成される表は
 * データ＋参照であり、将来インフラ側の設定へ変換する余地を残す。
 * このファイルはビルド時に Node で動く（実行時の核は Node 非依存）。
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { route, type RouteEntry } from "./dispatch.ts";
import { isEndpoint, type Endpoint } from "./endpoint.ts";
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

async function scanFiles(dir: string, base: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }),
    groups = await Promise.all(
      entries.map(async (entry): Promise<string[]> => {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          const nested = await scanFiles(full, base);
          return nested;
        }
        return [relative(base, full).split(sep).join("/")];
      }),
    );
  return groups.flat();
}

/**
 * 置き場を走査して宣言を集める。読み込み順は相対パスの辞書順で
 * 決定的にする（表の並び替えは routeTableData が別途行う）。
 */
export async function discoverEndpoints(endpointsDir: string): Promise<DiscoveredEndpoint[]> {
  const base = resolve(endpointsDir),
    scanned = await scanFiles(base, base),
    files = scanned.filter((file) => file.endsWith(".ts")).toSorted(),
    discovered: DiscoveredEndpoint[] = [];
  for (const file of files) {
    const loaded = (await import(pathToFileURL(join(base, file)).href)) as { default?: unknown },
      candidate: unknown = loaded.default;
    if (candidate !== undefined) {
      if (!isEndpoint(candidate)) {
        throw new Error(`default export is not an endpoint: ${file}`);
      }
      discovered.push({ endpoint: candidate, file });
    }
  }
  return discovered;
}

function signatureOf(entry: RouteTableEntry): string {
  return `${entry.method} ${entry.segments.map((segment) => (segment.kind === "static" ? `=${segment.value}` : ":")).join("/")}`;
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

/** 静的な区切りがパラメータより先に来る、決定的な並び替えのキー。 */
function sortKey(entry: RouteTableEntry): string {
  const segments = entry.segments
    .map((segment) => (segment.kind === "static" ? `a:${segment.value}` : "b:"))
    .join("/");
  return `${segments}|${entry.method}|${entry.path}|${entry.file}`;
}

/** 発見した宣言から表のデータを作る。重複は落とし、並び替える。 */
export function routeTableData(discovered: readonly DiscoveredEndpoint[]): RouteTableEntry[] {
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

/** ディスパッチ表モジュールのソース。import は絶対パスで固定する。 */
export function routeTableSource(
  entries: readonly RouteTableEntry[],
  endpointsDir: string,
  dispatchModule: string,
): string {
  const lines: string[] = [
    "// backend build が生成するディスパッチ表。手で編集しないこと。",
    `import { route, type RouteEntry } from ${JSON.stringify(dispatchModule)};`,
  ];
  for (const [index, entry] of entries.entries()) {
    lines.push(`import endpoint${index} from ${JSON.stringify(join(endpointsDir, entry.file))};`);
  }
  lines.push("", "export const routes: RouteEntry[] = [");
  for (const [index, entry] of entries.entries()) {
    lines.push(
      `  route({ auth: ${JSON.stringify(entry.auth)}, endpoint: endpoint${index}, method: ${JSON.stringify(entry.method)}, path: ${JSON.stringify(entry.path)}, segments: ${JSON.stringify(entry.segments)} }),`,
    );
  }
  lines.push("];", "");
  return lines.join("\n");
}

export interface BuildRouteTableOptions {
  endpointsDir: string;
  outFile: string;
  /** 生成コードが import する dispatch モジュールのパス。既定はこのファイルと同じ場所の dispatch.ts。 */
  dispatchModule?: string;
}

/** 置き場を走査し、表を outFile に書く。表のデータを返す。 */
export async function buildRouteTable(options: BuildRouteTableOptions): Promise<RouteTableEntry[]> {
  const discovered = await discoverEndpoints(options.endpointsDir),
    entries = routeTableData(discovered);
  assertAccessDeclared(entries);
  const dispatchModule =
    options.dispatchModule ?? fileURLToPath(new URL("dispatch.ts", import.meta.url));
  await mkdir(dirname(options.outFile), { recursive: true });
  await writeFile(
    options.outFile,
    routeTableSource(entries, resolve(options.endpointsDir), dispatchModule),
  );
  return entries;
}
