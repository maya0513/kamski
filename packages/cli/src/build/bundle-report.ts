import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { measureFileBytes, scanFilesRecursive, type FileMeasure } from "./shared.ts";

export interface BundleFile {
  bytes: number;
  gzipBytes: number;
  imports: string[];
  kind: string;
  path: string;
}

export interface BundleReport {
  files: BundleFile[];
  totalBytes: number;
  totalGzipBytes: number;
}

export async function measureFile(path: string): Promise<FileMeasure | null> {
  return measureFileBytes(path);
}

export function bundleImports(source: string): string[] {
  const imports = new Set<string>();
  const pattern =
    /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bexport\s+[^"']*?\bfrom\s*)["'](\.[^"']+)["']/gu;
  for (const match of source.matchAll(pattern)) {
    if (match[1] !== undefined) {
      imports.add(match[1]);
    }
  }
  return [...imports].toSorted();
}

function kindOf(path: string): string {
  if (path === "client.js") {
    return "client";
  }
  if (path.startsWith("islands/")) {
    return "island";
  }
  if (path.startsWith("pages/")) {
    return "page";
  }
  if (/^shared(?:[-.].*)?\.js$/u.test(path)) {
    return "shared";
  }
  return "other";
}

export async function analyzeBundle(assetsDir: string): Promise<BundleReport> {
  const names = (await scanFilesRecursive(assetsDir)).filter((name) => name.endsWith(".js"));
  const files: BundleFile[] = [];
  for (const path of names) {
    const bytes = await readFile(join(assetsDir, path));
    files.push({
      bytes: bytes.byteLength,
      gzipBytes: gzipSync(bytes).byteLength,
      imports: bundleImports(bytes.toString("utf8")),
      kind: kindOf(path),
      path,
    });
  }
  files.splice(
    0,
    files.length,
    ...files.toSorted((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)),
  );
  return {
    files,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    totalGzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
  };
}

export function formatBundleReport(report: BundleReport): string[] {
  if (report.files.length === 0) {
    return ["bundle: no JavaScript"];
  }
  const lines = report.files.map((file) => {
    const imports = file.imports.length === 0 ? "" : ` imports ${file.imports.join(", ")}`;
    return `bundle ${file.kind} ${file.path}: ${file.bytes} bytes (${file.gzipBytes} gzip)${imports}`;
  });
  lines.push(
    `bundle total: ${report.files.length} file(s), ${report.totalBytes} bytes (${report.totalGzipBytes} gzip)`,
  );
  return lines;
}

export interface ServerBundleReport {
  content: FileMeasure | null;
  contentRuntime: FileMeasure | null;
  server: FileMeasure | null;
  workers: FileMeasure | null;
}

export async function analyzeServerBundles(root: string): Promise<ServerBundleReport> {
  const serverDir = join(root, ".kamski", "internal", "server");
  const [server, workers, content, contentRuntime] = await Promise.all([
    measureFile(join(serverDir, "entry-server.js")),
    measureFile(join(serverDir, "entry-server.workers.js")),
    measureFile(join(root, ".kamski", "content.ts")),
    measureFile(join(root, ".kamski", "internal", "content-runtime.ts")),
  ]);
  return { content, contentRuntime, server, workers };
}

export function formatServerBundleReport(report: ServerBundleReport): string[] {
  const lines: string[] = [];
  if (report.server !== null) {
    lines.push(`bundle server: ${report.server.bytes} bytes (${report.server.gzipBytes} gzip)`);
  }
  if (report.workers !== null) {
    lines.push(`bundle workers: ${report.workers.bytes} bytes (${report.workers.gzipBytes} gzip)`);
  }
  if (report.content !== null) {
    lines.push(
      report.contentRuntime === null
        ? `content generated: ${report.content.bytes} bytes`
        : `content generated: ${report.content.bytes} bytes (server variant ${report.contentRuntime.bytes} bytes)`,
    );
  }
  return lines;
}
