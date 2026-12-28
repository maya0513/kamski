import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";

export function toPosix(path: string): string {
  return path.split(/[\\/]/u).join("/");
}

export function comparisonPath(path: string): string {
  return toPosix(path)
    .replace(/^[A-Za-z]:/u, "")
    .replace(/^\/+/u, "/");
}

export function relativePosix(from: string, to: string): string {
  return toPosix(relative(from, to));
}

export async function writeTextEnsured(path: string, source: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, source, "utf8");
}

export async function scanFilesRecursive(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      for (const nested of await scanFilesRecursive(join(dir, entry.name))) {
        files.push(`${entry.name}/${nested}`);
      }
    } else if (entry.isFile()) {
      files.push(entry.name);
    }
  }
  return files.toSorted();
}

export interface FileMeasure {
  bytes: number;
  gzipBytes: number;
}

export async function measureFileBytes(path: string): Promise<FileMeasure | null> {
  try {
    const bytes = await readFile(path);
    return { bytes: bytes.byteLength, gzipBytes: gzipSync(bytes).byteLength };
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
