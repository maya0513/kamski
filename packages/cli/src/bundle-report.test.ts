import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  analyzeBundle,
  analyzeServerBundles,
  bundleImports,
  formatBundleReport,
  formatServerBundleReport,
  measureFile,
} from "./build/bundle-report.ts";

describe("bundle report", () => {
  it("reports no JavaScript for a missing assets directory", async () => {
    const report = await analyzeBundle(join(tmpdir(), "kamski-no-such-assets"));
    expect(report).toEqual({ files: [], totalBytes: 0, totalGzipBytes: 0 });
    expect(formatBundleReport(report)).toEqual(["bundle: no JavaScript"]);
  });

  it("classifies, measures, and sorts the built JavaScript", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kamski-bundle-"));
    await mkdir(join(dir, "islands"), { recursive: true });
    await mkdir(join(dir, "pages"), { recursive: true });
    await writeFile(
      join(dir, "client.js"),
      'import "./shared-abc.js";\nimport("./pages/home.js");\nexport const x = 1;\n',
    );
    await writeFile(join(dir, "shared-abc.js"), `export const shared = "${"s".repeat(200)}";\n`);
    await writeFile(
      join(dir, "islands", "Counter.js"),
      'import { shared } from "../shared-abc.js";\n',
    );
    await writeFile(join(dir, "pages", "home.js"), "export default 1;\n");
    await writeFile(join(dir, "extra.js"), "export const extra = 2;\n");
    await writeFile(join(dir, "style.css"), "body {}\n");
    const report = await analyzeBundle(dir);
    expect(report.files.map((file) => [file.path, file.kind])).toEqual(
      expect.arrayContaining([
        ["client.js", "client"],
        ["shared-abc.js", "shared"],
        ["islands/Counter.js", "island"],
        ["pages/home.js", "page"],
        ["extra.js", "other"],
      ]),
    );
    expect(report.files).toHaveLength(5);
    expect(report.totalBytes).toBe(report.files.reduce((sum, file) => sum + file.bytes, 0));
    expect(report.totalGzipBytes).toBeGreaterThan(0);
    const client = report.files.find((file) => file.path === "client.js");
    expect(client?.imports).toEqual(["./pages/home.js", "./shared-abc.js"]);
    const lines = formatBundleReport(report);
    expect(lines.at(-1)).toContain("bundle total: 5 file(s)");
    expect(lines.some((line) => line.includes("imports ./pages/home.js"))).toBe(true);
    expect(lines.some((line) => line.startsWith("bundle page pages/home.js"))).toBe(true);
  });

  it("extracts relative imports once, in sorted order", () => {
    expect(
      bundleImports(
        'import a from "./a.js";\nimport "./a.js";\nexport { b } from "../b.js";\nimport("https://example.com/x.js");\n',
      ),
    ).toEqual(["../b.js", "./a.js"]);
    expect(bundleImports("export const x = 1;")).toEqual([]);
  });
});

describe("server bundle report", () => {
  it("measures the server, workers and generated content files", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-server-bundle-"));
    await mkdir(join(root, ".kamski", "internal", "server"), { recursive: true });
    await writeFile(join(root, ".kamski", "internal", "server", "entry-server.js"), "export {};");
    await writeFile(join(root, ".kamski", "content.ts"), "export const content = 1;\n");
    await writeFile(join(root, ".kamski", "internal", "content-runtime.ts"), "export {};\n");
    const report = await analyzeServerBundles(root);
    expect(report.server?.bytes).toBe(10);
    expect(report.workers).toBeNull();
    expect(report.content?.bytes).toBe(26);
    expect(report.contentRuntime?.bytes).toBe(11);
    const lines = formatServerBundleReport(report);
    expect(lines[0]).toMatch(/^bundle server: 10 bytes \(\d+ gzip\)$/u);
    expect(lines[1]).toBe("content generated: 26 bytes (server variant 11 bytes)");
    expect(await measureFile(join(root, "missing.js"))).toBeNull();
  });

  it("reports nothing without build output and omits a missing runtime variant", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-server-bundle-"));
    expect(formatServerBundleReport(await analyzeServerBundles(root))).toEqual([]);
    await mkdir(join(root, ".kamski", "internal", "server"), { recursive: true });
    await writeFile(
      join(root, ".kamski", "internal", "server", "entry-server.workers.js"),
      "export {};",
    );
    await writeFile(join(root, ".kamski", "content.ts"), "export {};\n");
    const lines = formatServerBundleReport(await analyzeServerBundles(root));
    expect(lines[0]).toMatch(/^bundle workers: 10 bytes/u);
    expect(lines[1]).toBe("content generated: 11 bytes");
  });
});
