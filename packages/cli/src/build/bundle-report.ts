import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { scanFiles } from "./build-helpers.ts";

export type BundleFileKind = "client" | "island" | "page" | "shared" | "other";

export interface BundleFileReport {
  path: string;
  kind: BundleFileKind;
  bytes: number;
  gzipBytes: number;
  imports: string[];
}

export interface BundleReport {
  files: BundleFileReport[];
  totalBytes: number;
  totalGzipBytes: number;
}

function kindOf(path: string): BundleFileKind {
  if (path === "client.js") {
    return "client";
  }
  if (path.startsWith("islands/")) {
    return "island";
  }
  if (path.startsWith("pages/")) {
    return "page";
  }
  if (/^shared-[^/]+\.js$/u.test(path)) {
    return "shared";
  }
  return "other";
}

const IMPORT_PATTERN = /(?:from\s*|import\s*\(\s*|import\s+)["'](?<specifier>\.[^"']+)["']/gu;

export function bundleImports(source: string): string[] {
  const imports = new Set<string>();
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    imports.add(String(match.groups?.specifier));
  }
  return [...imports].toSorted();
}

export async function analyzeBundle(assetsDir: string): Promise<BundleReport> {
  if (!existsSync(assetsDir)) {
    return { files: [], totalBytes: 0, totalGzipBytes: 0 };
  }
  const scanned = await scanFiles(assetsDir),
    jsFiles = scanned.filter((file) => file.endsWith(".js")).toSorted(),
    files = await Promise.all(
      jsFiles.map(async (file): Promise<BundleFileReport> => {
        const bytes = await readFile(join(assetsDir, file));
        return {
          bytes: bytes.byteLength,
          gzipBytes: gzipSync(bytes).byteLength,
          imports: bundleImports(bytes.toString("utf8")),
          kind: kindOf(file),
          path: file,
        };
      }),
    );
  files.sort((a, b) => b.gzipBytes - a.gzipBytes || a.path.localeCompare(b.path));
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
  const lines = report.files.map(
    (file) =>
      `bundle ${file.kind} ${file.path} ${file.bytes} bytes (${file.gzipBytes} gzip)${
        file.imports.length === 0 ? "" : ` imports ${file.imports.join(", ")}`
      }`,
  );
  lines.push(
    `bundle total: ${report.files.length} file(s), ${report.totalBytes} bytes (${report.totalGzipBytes} gzip)`,
  );
  return lines;
}

export interface MeasuredFile {
  bytes: number;
  gzipBytes: number;
}

export async function measureFile(path: string): Promise<MeasuredFile | null> {
  if (!existsSync(path)) {
    return null;
  }
  const bytes = await readFile(path);
  return { bytes: bytes.byteLength, gzipBytes: gzipSync(bytes).byteLength };
}

export interface ServerBundleReport {
  content: MeasuredFile | null;
  contentRuntime: MeasuredFile | null;
  server: MeasuredFile | null;
  workers: MeasuredFile | null;
}

export async function analyzeServerBundles(root: string): Promise<ServerBundleReport> {
  const serverDir = join(root, ".kamski", "internal", "server"),
    [server, workers, content, contentRuntime] = await Promise.all([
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
    const runtime =
      report.contentRuntime === null
        ? ""
        : ` (server variant ${report.contentRuntime.bytes} bytes)`;
    lines.push(`content generated: ${report.content.bytes} bytes${runtime}`);
  }
  return lines;
}
