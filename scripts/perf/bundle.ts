import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";
import { measurementHeader, rootDir } from "./shared.ts";

const STATIC_IMPORT = /(?:from\s*|import\s+)["'](?<specifier>\.[^"']+)["']/gu;
const DYNAMIC_IMPORT = /import\s*\(\s*["'](?<specifier>\.[^"']+)["']\s*\)/gu;

interface BundleFile {
  bytes: number;
  dynamicImports: string[];
  gzipBytes: number;
  path: string;
  staticImports: string[];
}

function resolveSpecifier(fromPath: string, specifier: string): string {
  return join(dirname(fromPath), specifier).split("\\").join("/");
}

function readBundle(assetsDir: string): Map<string, BundleFile> {
  const files = new Map<string, BundleFile>();
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(path);
      } else if (entry.name.endsWith(".js")) {
        const relativePath = relative(assetsDir, path).split("\\").join("/");
        const content = readFileSync(path);
        const source = content.toString("utf8");
        files.set(relativePath, {
          bytes: content.byteLength,
          dynamicImports: [...source.matchAll(DYNAMIC_IMPORT)].map((match) =>
            resolveSpecifier(relativePath, String(match.groups?.specifier)),
          ),
          gzipBytes: gzipSync(content).byteLength,
          path: relativePath,
          staticImports: [...source.matchAll(STATIC_IMPORT)].map((match) =>
            resolveSpecifier(relativePath, String(match.groups?.specifier)),
          ),
        });
      }
    }
  };
  visit(assetsDir);
  return files;
}

function staticGraph(files: Map<string, BundleFile>, entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const path = queue.pop() as string;
    if (seen.has(path)) {
      continue;
    }
    seen.add(path);
    for (const target of files.get(path)?.staticImports ?? []) {
      queue.push(target);
    }
  }
  return seen;
}

function sum(files: Map<string, BundleFile>, paths: Iterable<string>): [number, number] {
  let bytes = 0;
  let gzipBytes = 0;
  for (const path of paths) {
    const file = files.get(path);
    if (file !== undefined) {
      bytes += file.bytes;
      gzipBytes += file.gzipBytes;
    }
  }
  return [bytes, gzipBytes];
}

console.log(measurementHeader("client bundle sizes from the built dogfooding apps"));
for (const app of process.argv.slice(2).length > 0 ? process.argv.slice(2) : ["halls"]) {
  const assetsDir = join(rootDir, "dogfooding", app, "dist", "assets");
  if (!existsSync(join(assetsDir, "client.js"))) {
    throw new Error(`${app} has no built client bundle; run kamski build in dogfooding/${app}`);
  }
  const files = readBundle(assetsDir);
  const graph = staticGraph(files, "client.js");
  const [graphBytes, graphGzip] = sum(files, graph);
  const [totalBytes, totalGzip] = sum(files, files.keys());
  console.log(
    `${app} loader static import graph: ${graph.size} file(s), ${graphBytes} B raw, ${graphGzip} B gzip`,
  );
  console.log(
    `${app} client JavaScript total: ${files.size} file(s), ${totalBytes} B raw, ${totalGzip} B gzip`,
  );
  const lazy = [...files.values()]
    .filter((file) => !graph.has(file.path))
    .toSorted((a, b) => b.gzipBytes - a.gzipBytes);
  for (const file of lazy) {
    console.log(`  lazy ${file.path}: ${file.bytes} B raw, ${file.gzipBytes} B gzip`);
  }
}
