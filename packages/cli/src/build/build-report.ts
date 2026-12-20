import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { EndpointSummary } from "./build-helpers.ts";
import type { BuildResult } from "./build.ts";
import { analyzeBundle } from "./bundle-report.ts";

export interface BundleSize {
  bytes: number;
  files: number;
  gzipBytes: number;
}

export interface NoteGroup {
  count: number;
  kind: string;
  messages: string[];
}

export interface NotesSummary {
  byKind: NoteGroup[];
  total: number;
  unique: number;
}

export interface BuildReport {
  bundles: {
    client: BundleSize;
    server: BundleSize | null;
    workers: BundleSize | null;
  };
  endpoints: EndpointSummary[];
  feedPaths: string[];
  notes: NotesSummary;
  pages: number;
  pluginPaths: string[];
  skipped: string[];
  version: 1;
  written: string[];
  writtenBytes: number;
}

const NOTE_CAP = 3;

export function noteKind(note: string): string {
  if (note.startsWith("kamski content:")) {
    return "content";
  }
  if (note.startsWith("kamski i18n:")) {
    return "i18n";
  }
  if (note.startsWith("workers variant ")) {
    return "workers-variant";
  }
  if (note.startsWith("openapi output was skipped")) {
    return "openapi";
  }
  if (note.includes("declares file fields totaling")) {
    return "body-limit";
  }
  if (note.startsWith("load for ")) {
    return "skipped-page";
  }
  return "other";
}

export function summarizeNotes(notes: readonly string[]): NotesSummary {
  const seen = new Set<string>(),
    byKind: NoteGroup[] = [],
    groups = new Map<string, NoteGroup>();
  for (const note of notes) {
    if (!seen.has(note)) {
      seen.add(note);
      const kind = noteKind(note);
      let group = groups.get(kind);
      if (group === undefined) {
        group = { count: 0, kind, messages: [] };
        groups.set(kind, group);
        byKind.push(group);
      }
      group.count += 1;
      group.messages.push(note);
    }
  }
  return { byKind, total: notes.length, unique: seen.size };
}

export function formatNoteLines(
  notes: NotesSummary,
  verbose: boolean,
  verboseHint: boolean,
): string[] {
  if (notes.total === 0) {
    return ["notes: 0"];
  }
  const kinds = notes.byKind.map((group) => `${group.kind}: ${group.count}`).join(", "),
    lines = [`notes: ${notes.total} (${notes.unique} unique) — ${kinds}`];
  for (const group of notes.byKind) {
    const shown = verbose ? group.messages : group.messages.slice(0, NOTE_CAP);
    for (const message of shown) {
      lines.push(`note [${group.kind}] ${message}`);
    }
    if (shown.length < group.messages.length) {
      lines.push(
        `note [${group.kind}] … and ${group.messages.length - shown.length} more ${group.kind} note(s)${verboseHint ? "; run with --verbose to see all" : ""}`,
      );
    }
  }
  return lines;
}

async function measureBundleFile(path: string): Promise<BundleSize | null> {
  if (!existsSync(path)) {
    return null;
  }
  const bytes = await readFile(path);
  return { bytes: bytes.byteLength, files: 1, gzipBytes: gzipSync(bytes).byteLength };
}

async function writtenBytes(root: string, written: readonly string[]): Promise<number> {
  const sizes = await Promise.all(
    written.map(async (file) => {
      try {
        const info = await stat(join(root, file));
        return info.size;
      } catch {
        return 0;
      }
    }),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

export async function collectBuildReport(root: string, result: BuildResult): Promise<BuildReport> {
  const serverDir = join(root, ".kamski", "internal", "server"),
    [client, server, workers, bytes] = await Promise.all([
      analyzeBundle(join(result.outDir, "assets")),
      measureBundleFile(join(serverDir, "entry-server.js")),
      measureBundleFile(join(serverDir, "entry-server.workers.js")),
      writtenBytes(root, result.written),
    ]);
  return {
    bundles: {
      client: {
        bytes: client.totalBytes,
        files: client.files.length,
        gzipBytes: client.totalGzipBytes,
      },
      server,
      workers,
    },
    endpoints: result.endpoints,
    feedPaths: result.feedPaths,
    notes: summarizeNotes(result.notes),
    pages: result.pages,
    pluginPaths: result.pluginPaths,
    skipped: result.skipped,
    version: 1,
    written: result.written,
    writtenBytes: bytes,
  };
}

function bundleLine(name: string, size: BundleSize): string {
  return `bundle ${name}: ${size.files} file(s), ${size.bytes} bytes (${size.gzipBytes} gzip)`;
}

export function formatBuildReport(report: BuildReport, verbose: boolean): string[] {
  const lines = [
    `build: ${report.pages} page(s), ${report.written.length} file(s) written (${report.writtenBytes} bytes), ${report.endpoints.length} endpoint(s), ${report.skipped.length} skipped route(s)`,
    bundleLine("client", report.bundles.client),
  ];
  if (report.bundles.server !== null) {
    lines.push(bundleLine("server", report.bundles.server));
  }
  if (report.bundles.workers !== null) {
    lines.push(bundleLine("workers", report.bundles.workers));
  }
  lines.push(...formatNoteLines(report.notes, verbose, true));
  if (verbose) {
    for (const file of report.written) {
      lines.push(`built ${file}`);
    }
    for (const endpoint of report.endpoints) {
      lines.push(`endpoint ${endpoint.method} ${endpoint.path} (${endpoint.file})`);
    }
    for (const pattern of report.skipped) {
      lines.push(`skipped (rendered at request time): ${pattern}`);
    }
  }
  return lines;
}
