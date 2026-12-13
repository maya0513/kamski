import { mkdtemp, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  copyFileWithDirs,
  recordWritten,
  writeFileWithDirs,
  writeTrackedFile,
} from "../src/write-file.ts";

describe("writeFileWithDirs", () => {
  it("creates parent directories and skips rewriting identical content", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-write-file-")),
      file = join(root, "nested", "entry.ts");
    await writeFileWithDirs(file, "export const x = 1;\n");
    expect(await readFile(file, "utf8")).toBe("export const x = 1;\n");
    const past = new Date("2001-02-03T04:05:06Z");
    await utimes(file, past, past);
    await writeFileWithDirs(file, "export const x = 1;\n");
    expect((await stat(file)).mtimeMs).toBe(past.getTime());
    await writeFileWithDirs(file, "export const x = 2;\n");
    expect(await readFile(file, "utf8")).toBe("export const x = 2;\n");
    expect((await stat(file)).mtimeMs).toBeGreaterThan(past.getTime());
  });

  it("compares binary content by bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-write-file-")),
      file = join(root, "image.bin");
    await writeFileWithDirs(file, new Uint8Array([1, 2, 3]));
    const past = new Date("2001-02-03T04:05:06Z");
    await utimes(file, past, past);
    await writeFileWithDirs(file, new Uint8Array([1, 2, 3]));
    expect((await stat(file)).mtimeMs).toBe(past.getTime());
    await writeFileWithDirs(file, new Uint8Array([1, 2, 4]));
    expect([...(await readFile(file))]).toEqual([1, 2, 4]);
  });
});

describe("copyFileWithDirs and writeTrackedFile", () => {
  it("copies into nested directories and records tracked writes", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-write-file-")),
      source = join(root, "source.txt");
    await writeFile(source, "copied");
    await copyFileWithDirs(source, join(root, "dist", "nested", "source.txt"));
    expect(await readFile(join(root, "dist", "nested", "source.txt"), "utf8")).toBe("copied");
    const written: string[] = [];
    const recorded = await writeTrackedFile({
      content: "tracked",
      root,
      target: join(root, "dist", "tracked.txt"),
      written,
    });
    expect(recorded).toBe(join("dist", "tracked.txt"));
    expect(written).toEqual([join("dist", "tracked.txt")]);
    await expect(
      writeTrackedFile({ content: "tracked", root, target: join(root, "dist", "tracked.txt") }),
    ).resolves.toBe(join("dist", "tracked.txt"));
  });
});

describe("recordWritten", () => {
  it("records target paths relative to the root", () => {
    const written: string[] = [];
    recordWritten(written, "/app", ["/app/dist/a.html", "/app/dist/b.html"]);
    expect(written).toEqual([join("dist", "a.html"), join("dist", "b.html")]);
  });
});
