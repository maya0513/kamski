import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BuildResult } from "./build.ts";
import type { EndpointListEntry } from "./build-helpers.ts";
import { analyzeBundle, measureFile } from "./bundle-report.ts";

export interface NoteSummary {
  byKind: { count: number; kind: string; messages: string[] }[];
  total: number;
  unique: number;
}

export function noteKind(note: string): string {
  if (note.startsWith("kamski content:")) {
    return "content";
  }
  if (note.startsWith("kamski i18n:")) {
    return "i18n";
  }
  if (note.startsWith("workers variant")) {
    return "workers-variant";
  }
  if (note.startsWith("openapi ")) {
    return "openapi";
  }
  if (note.startsWith("endpoint ") && note.includes("file fields")) {
    return "body-limit";
  }
  if (note.startsWith("load for ") && note.includes("skipped")) {
    return "skipped-page";
  }
  if (note.startsWith("kamski size:")) {
    return "size";
  }
  return "other";
}

export function summarizeNotes(notes: readonly string[]): NoteSummary {
  const seen = new Set<string>();
  const byKind: NoteSummary["byKind"] = [];
  for (const note of notes) {
    if (seen.has(note)) {
      continue;
    }
    seen.add(note);
    const kind = noteKind(note);
    let group = byKind.find((entry) => entry.kind === kind);
    if (group === undefined) {
      group = { count: 0, kind, messages: [] };
      byKind.push(group);
    }
    group.count += 1;
    group.messages.push(note);
  }
  return { byKind, total: notes.length, unique: seen.size };
}

export function formatNoteLines(
  summary: NoteSummary,
  verbose: boolean,
  hasVerboseFlag: boolean,
): string[] {
  if (summary.total === 0) {
    return ["notes: 0"];
  }
  const kinds = summary.byKind.map((group) => `${group.kind}: ${group.count}`).join(", ");
  const lines = [`notes: ${summary.total} (${summary.unique} unique) — ${kinds}`];
  for (const group of summary.byKind) {
    const shown = verbose ? group.messages : group.messages.slice(0, 3);
    for (const message of shown) {
      lines.push(`note [${group.kind}] ${message}`);
    }
    const hidden = group.messages.length - shown.length;
    if (hidden > 0) {
      lines.push(
        `note [${group.kind}] … and ${hidden} more ${group.kind} note(s)${hasVerboseFlag ? "; run with --verbose to see all" : ""}`,
      );
    }
  }
  return lines;
}

export interface BundleMeasure {
  bytes: number;
  files: number;
  gzipBytes: number;
}

export interface BuildReport {
  bundles: {
    client: BundleMeasure;
    server: BundleMeasure | null;
    workers: BundleMeasure | null;
  };
  endpoints: EndpointListEntry[];
  feedPaths: string[];
  notes: NoteSummary;
  pages: number;
  pluginPaths: string[];
  skipped: string[];
  version: 1;
  written: string[];
  writtenBytes: number;
}

async function singleFileMeasure(path: string): Promise<BundleMeasure | null> {
  const measure = await measureFile(path);
  return measure === null ? null : { bytes: measure.bytes, files: 1, gzipBytes: measure.gzipBytes };
}

export async function collectBuildReport(root: string, result: BuildResult): Promise<BuildReport> {
  const client = await analyzeBundle(join(result.outDir, "assets"));
  const serverDir = join(root, ".kamski", "internal", "server");
  const [server, workers] = await Promise.all([
    singleFileMeasure(join(serverDir, "entry-server.js")),
    singleFileMeasure(join(serverDir, "entry-server.workers.js")),
  ]);
  let writtenBytes = 0;
  for (const file of result.written) {
    try {
      writtenBytes += (await readFile(join(root, file))).byteLength;
    } catch {}
  }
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
    writtenBytes,
  };
}

function bundleLine(label: string, measure: BundleMeasure): string {
  return `bundle ${label}: ${measure.files} file(s), ${measure.bytes} bytes (${measure.gzipBytes} gzip)`;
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
      const transport =
        endpoint.transport === undefined ? "" : ` transport=${endpoint.transport.join(",")}`;
      lines.push(`endpoint ${endpoint.method} ${endpoint.path} (${endpoint.file})${transport}`);
    }
    for (const skipped of report.skipped) {
      lines.push(`skipped (rendered at request time): ${skipped}`);
    }
  }
  return lines;
}
