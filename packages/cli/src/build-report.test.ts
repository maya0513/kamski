import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { BuildResult } from "./build/build.ts";
import {
  collectBuildReport,
  formatBuildReport,
  formatNoteLines,
  noteKind,
  summarizeNotes,
  type BuildReport,
} from "./build/build-report.ts";

const contentNote = (id: string): string =>
  `kamski content: collection "posts" entry "${id}" has no ja version`;

describe("note kinds", () => {
  it("classifies every note the build produces", () => {
    expect(noteKind(contentNote("a"))).toBe("content");
    expect(noteKind('kamski i18n: message "x" is defined but never used')).toBe("i18n");
    expect(noteKind('workers variant "lib/a.workers.ts" is not used: its base module')).toBe(
      "workers-variant",
    );
    expect(noteKind("openapi output was skipped: the app has no endpoints")).toBe("openapi");
    expect(noteKind("endpoint POST /x (x.ts) declares file fields totaling up to 10 bytes")).toBe(
      "body-limit",
    );
    expect(noteKind("load for /old returned a redirect; the page was skipped")).toBe(
      "skipped-page",
    );
    expect(noteKind("kamski size: the server bundle is 2000000 bytes")).toBe("size");
    expect(noteKind("something else entirely")).toBe("other");
  });

  it("deduplicates notes and groups the rest by kind in first-seen order", () => {
    const summary = summarizeNotes([
      contentNote("a"),
      'kamski i18n: message "x" is defined but never used',
      contentNote("a"),
      contentNote("b"),
    ]);
    expect(summary).toEqual({
      byKind: [
        { count: 2, kind: "content", messages: [contentNote("a"), contentNote("b")] },
        {
          count: 1,
          kind: "i18n",
          messages: ['kamski i18n: message "x" is defined but never used'],
        },
      ],
      total: 4,
      unique: 3,
    });
    expect(summarizeNotes([])).toEqual({ byKind: [], total: 0, unique: 0 });
  });
});

describe("note lines", () => {
  it("always reports the count and kinds, capping each kind in the summary", () => {
    const notes = summarizeNotes([
      contentNote("a"),
      contentNote("b"),
      contentNote("c"),
      contentNote("d"),
      contentNote("e"),
      contentNote("a"),
    ]);
    expect(formatNoteLines(notes, false, true)).toEqual([
      "notes: 6 (5 unique) — content: 5",
      `note [content] ${contentNote("a")}`,
      `note [content] ${contentNote("b")}`,
      `note [content] ${contentNote("c")}`,
      "note [content] … and 2 more content note(s); run with --verbose to see all",
    ]);
    const verbose = formatNoteLines(notes, true, true);
    expect(verbose).toHaveLength(6);
    expect(verbose.at(-1)).toBe(`note [content] ${contentNote("e")}`);
  });

  it("omits the verbose hint where there is no verbose flag and reports zero notes", () => {
    const notes = summarizeNotes([
      contentNote("a"),
      contentNote("b"),
      contentNote("c"),
      contentNote("d"),
    ]);
    expect(formatNoteLines(notes, false, false).at(-1)).toBe(
      "note [content] … and 1 more content note(s)",
    );
    expect(formatNoteLines(summarizeNotes([]), false, true)).toEqual(["notes: 0"]);
  });
});

function fakeResult(root: string, overrides: Partial<BuildResult> = {}): BuildResult {
  return {
    endpoints: [{ file: "health.ts", method: "GET", path: "/api/health" }],
    feedPaths: ["/blog.xml"],
    notes: [contentNote("a"), contentNote("a")],
    outDir: join(root, "dist"),
    pages: 2,
    pluginPaths: ["/plugin.txt"],
    skipped: ["/live"],
    written: ["dist/index.html", "dist/assets/client.js", "dist/gone.html"],
    ...overrides,
  };
}

describe("build report", () => {
  it("measures client, server and workers bundles and the written output", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-report-"));
    await mkdir(join(root, "dist", "assets"), { recursive: true });
    await mkdir(join(root, ".kamski", "internal", "server"), { recursive: true });
    await writeFile(join(root, "dist", "index.html"), "<html></html>\n");
    await writeFile(join(root, "dist", "assets", "client.js"), "export const x = 1;\n");
    await writeFile(
      join(root, ".kamski", "internal", "server", "entry-server.js"),
      `export const server = "${"s".repeat(100)}";\n`,
    );
    await writeFile(
      join(root, ".kamski", "internal", "server", "entry-server.workers.js"),
      "export const workers = 1;\n",
    );
    const report = await collectBuildReport(root, fakeResult(root));
    expect(Object.keys(report).toSorted()).toEqual([
      "bundles",
      "endpoints",
      "feedPaths",
      "notes",
      "pages",
      "pluginPaths",
      "skipped",
      "version",
      "written",
      "writtenBytes",
    ]);
    expect(report.version).toBe(1);
    expect(report.pages).toBe(2);
    expect(report.bundles.client.files).toBe(1);
    expect(report.bundles.client.bytes).toBe(20);
    expect(report.bundles.client.gzipBytes).toBeGreaterThan(0);
    expect(report.bundles.server?.files).toBe(1);
    expect(report.bundles.server?.bytes).toBeGreaterThan(100);
    expect(report.bundles.workers?.bytes).toBe(26);
    expect(report.writtenBytes).toBe(14 + 20);
    expect(report.notes).toEqual({
      byKind: [{ count: 1, kind: "content", messages: [contentNote("a")] }],
      total: 2,
      unique: 1,
    });
  });

  it("reports missing server and workers bundles as null", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-report-"));
    const report = await collectBuildReport(root, fakeResult(root, { written: [] }));
    expect(report.bundles).toEqual({
      client: { bytes: 0, files: 0, gzipBytes: 0 },
      server: null,
      workers: null,
    });
    expect(report.writtenBytes).toBe(0);
  });

  it("formats a summary by default and the full enumeration when verbose", () => {
    const report: BuildReport = {
      bundles: {
        client: { bytes: 20, files: 1, gzipBytes: 40 },
        server: { bytes: 120, files: 1, gzipBytes: 60 },
        workers: { bytes: 27, files: 1, gzipBytes: 47 },
      },
      endpoints: [{ file: "health.ts", method: "GET", path: "/api/health" }],
      feedPaths: ["/blog.xml"],
      notes: summarizeNotes([contentNote("a")]),
      pages: 2,
      pluginPaths: [],
      skipped: ["/live"],
      version: 1,
      written: ["dist/index.html"],
      writtenBytes: 34,
    };
    expect(formatBuildReport(report, false)).toEqual([
      "build: 2 page(s), 1 file(s) written (34 bytes), 1 endpoint(s), 1 skipped route(s)",
      "bundle client: 1 file(s), 20 bytes (40 gzip)",
      "bundle server: 1 file(s), 120 bytes (60 gzip)",
      "bundle workers: 1 file(s), 27 bytes (47 gzip)",
      "notes: 1 (1 unique) — content: 1",
      `note [content] ${contentNote("a")}`,
    ]);
    const verbose = formatBuildReport(report, true);
    expect(verbose.slice(6)).toEqual([
      "built dist/index.html",
      "endpoint GET /api/health (health.ts)",
      "skipped (rendered at request time): /live",
    ]);
    const bare: BuildReport = {
      ...report,
      bundles: { client: { bytes: 0, files: 0, gzipBytes: 0 }, server: null, workers: null },
      notes: summarizeNotes([]),
    };
    expect(formatBuildReport(bare, false)).toEqual([
      "build: 2 page(s), 1 file(s) written (34 bytes), 1 endpoint(s), 1 skipped route(s)",
      "bundle client: 0 file(s), 0 bytes (0 gzip)",
      "notes: 0",
    ]);
  });
});
