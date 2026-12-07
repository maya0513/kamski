/**
 * ビルド時のディスパッチ表生成。置き場（ディレクトリ）を走査して
 * 各ファイルの default export（endpoint() の宣言）を集め、宣言の
 * 内容（method / path / auth）から表のデータを生成する。配置に
 * 意味は持たせない。default export がなければ読み飛ばし、
 * エンドポイントでなければ落とす。発見は宣言ファイルのトップ
 * レベルを実行する、という仕組み上の前提がある。生成される表は
 * データ＋参照であり、将来インフラ側の設定へ変換する余地を残す。
 * このファイルはビルド時に Node で動く（実行時の核は Node 非依存）。
 * 表の組み立てそのもの（宣言→データ→RouteEntry）は Node 非依存の
 * route-table.ts に置き、ここからは再 export する。生成エントリが
 * 束ねるのは route-table.ts の方であり、Node の API を実行時の
 * バンドルへ持ち込まない。
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isEndpoint } from "../endpoints/endpoint.ts";
import {
  assertAccessDeclared,
  routeTableData,
  type DiscoveredEndpoint,
  type RouteTableEntry,
} from "../routing/route-table.ts";

export {
  assertAccessDeclared,
  createRouteEntries,
  routeTableData,
  type DiscoveredEndpoint,
  type RouteTableEntry,
} from "../routing/route-table.ts";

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
    options.dispatchModule ?? fileURLToPath(new URL("../endpoints/dispatch.ts", import.meta.url));
  await mkdir(dirname(options.outFile), { recursive: true });
  await writeFile(
    options.outFile,
    routeTableSource(entries, resolve(options.endpointsDir), dispatchModule),
  );
  return entries;
}
