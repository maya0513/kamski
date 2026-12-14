import { mkdir, readdir, realpath, rename, writeFile } from "node:fs/promises";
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

async function scanEndpointFiles(dir: string, base: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }),
    groups = await Promise.all(
      entries.map(async (entry): Promise<string[]> => {
        const full = join(dir, entry.name);
        if (entry.isSymbolicLink() || entry.name.startsWith(".")) {
          return [];
        }
        if (entry.isDirectory()) {
          const nested = await scanEndpointFiles(full, base);
          return nested;
        }
        return [relative(base, full).split(sep).join("/")];
      }),
    );
  return groups.flat();
}

export async function discoverEndpoints(endpointsDir: string): Promise<DiscoveredEndpoint[]> {
  const base = resolve(endpointsDir),
    scanned = await scanEndpointFiles(base, base),
    files = scanned
      .filter(
        (file) =>
          file.endsWith(".ts") &&
          !file.endsWith(".d.ts") &&
          !file.endsWith(".test.ts") &&
          !file.endsWith(".spec.ts"),
      )
      .toSorted(),
    discovered: DiscoveredEndpoint[] = [];
  for (const file of files) {
    const realFile = await realpath(join(base, file));
    const loaded = (await import(pathToFileURL(realFile).href)) as { default?: unknown },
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

export function routeTableSource(
  entries: readonly RouteTableEntry[],
  endpointsDir: string,
  dispatchModule: string,
): string {
  const lines: string[] = [
    "// backend build が生成するディスパッチ表。手で編集しないこと。",
    `import { defineRoute, type RouteEntry } from ${JSON.stringify(dispatchModule)};`,
  ];
  for (const [index, entry] of entries.entries()) {
    lines.push(`import endpoint${index} from ${JSON.stringify(join(endpointsDir, entry.file))};`);
  }
  lines.push("", "export const routes: RouteEntry[] = [");
  for (const [index, entry] of entries.entries()) {
    lines.push(
      `  defineRoute({ auth: ${JSON.stringify(entry.auth)}, endpoint: endpoint${index}, method: ${JSON.stringify(entry.method)}, path: ${JSON.stringify(entry.path)}, segments: ${JSON.stringify(entry.segments)} }),`,
    );
  }
  lines.push("];", "");
  return lines.join("\n");
}

export interface BuildRouteTableOptions {
  endpointsDir: string;
  outFile: string;
  dispatchModule?: string;
}

export async function buildRouteTable(options: BuildRouteTableOptions): Promise<RouteTableEntry[]> {
  const discovered = await discoverEndpoints(options.endpointsDir),
    entries = routeTableData(discovered);
  assertAccessDeclared(entries);
  const dispatchModule =
    options.dispatchModule ?? fileURLToPath(new URL("../endpoints/dispatch.ts", import.meta.url));
  await mkdir(dirname(options.outFile), { recursive: true });
  const tmpFile = `${options.outFile}.tmp-${process.pid}`;
  await writeFile(
    tmpFile,
    routeTableSource(entries, resolve(options.endpointsDir), dispatchModule),
  );
  await rename(tmpFile, options.outFile);
  return entries;
}
