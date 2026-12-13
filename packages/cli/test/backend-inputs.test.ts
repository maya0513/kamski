import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { collectBackendInputs } from "../src/build/backend-inputs.ts";
import { frameworkBackendPaths, frameworkDir } from "../src/build/framework-paths.ts";
import { resolveConfig } from "@kamski-js/frontend/internal";

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-inputs-"));
  return dir;
}

async function writePackage(dir: string, layout: "src" | "dist"): Promise<void> {
  await mkdir(join(dir, layout), { recursive: true });
  await writeFile(join(dir, "package.json"), "{}");
  await writeFile(join(dir, layout, layout === "src" ? "index.ts" : "index.js"), "");
}

describe("frameworkDir", () => {
  it("finds a sibling frontend package in the workspace layout", async () => {
    const root = await tempRoot(),
      frontend = join(root, "frontend"),
      start = join(root, "cli", "src", "build");
    await writePackage(frontend, "src");
    await mkdir(start, { recursive: true });
    expect(frameworkDir(start)).toBe(join(frontend, "src"));
  });

  it("finds the frontend package under node_modules", async () => {
    const root = await tempRoot(),
      frontend = join(root, "node_modules", "@kamski-js", "frontend"),
      start = join(root, "node_modules", "@kamski-js", "cli", "dist", "build");
    await writePackage(frontend, "dist");
    await mkdir(start, { recursive: true });
    expect(frameworkDir(start)).toBe(join(frontend, "dist"));
  });

  it("prefers the source layout when both src and dist are present", async () => {
    const root = await tempRoot(),
      frontend = join(root, "frontend"),
      start = join(root, "cli", "src");
    await writePackage(frontend, "src");
    await writePackage(frontend, "dist");
    await mkdir(start, { recursive: true });
    expect(frameworkDir(start)).toBe(join(frontend, "src"));
  });

  it("falls back to the start directory when no frontend package is found", async () => {
    const root = await tempRoot(),
      start = join(root, "a", "b");
    await mkdir(start, { recursive: true });
    expect(frameworkDir(start)).toBe(start);
  });
});

describe("frameworkBackendPaths", () => {
  it("finds a source-layout backend beside the cli package", async () => {
    const root = await tempRoot(),
      start = join(root, "cli", "src", "build"),
      backend = join(root, "backend");
    await writePackage(backend, "src");
    await mkdir(start, { recursive: true });
    expect(frameworkBackendPaths(start)).toEqual({
      index: join(backend, "src", "index.ts"),
      internal: join(backend, "src", "internal.ts"),
    });
  });

  it("finds a compiled backend under node_modules", async () => {
    const root = await tempRoot(),
      start = join(root, "node_modules", "@kamski-js", "cli", "dist"),
      backend = join(root, "node_modules", "@kamski-js", "backend");
    await writePackage(backend, "dist");
    await mkdir(start, { recursive: true });
    expect(frameworkBackendPaths(start)).toEqual({
      index: join(backend, "dist", "index.js"),
      internal: join(backend, "dist", "internal.js"),
    });
  });

  it("answers null when no backend package is found", async () => {
    const root = await tempRoot(),
      start = join(root, "a", "b");
    await mkdir(start, { recursive: true });
    expect(frameworkBackendPaths(start)).toBeNull();
  });
});

describe("collectBackendInputs", () => {
  it("collects only TypeScript endpoint files", async () => {
    const root = await tempRoot(),
      endpointsDir = join(root, "endpoints"),
      start = join(root, "cli", "src"),
      backend = join(root, "backend");
    await mkdir(endpointsDir, { recursive: true });
    await writeFile(join(endpointsDir, "a.ts"), "");
    await writeFile(join(endpointsDir, "b.md"), "");
    await writePackage(backend, "src");
    await mkdir(start, { recursive: true });
    const inputs = await collectBackendInputs(root, resolveConfig(), start);
    expect(inputs.endpointsFiles).toEqual(["a.ts"]);
    expect(inputs.backend?.internal).toBe(join(backend, "src", "internal.ts"));
  });
});

describe("frameworkPackageDir search bound", () => {
  it("stops after ten levels", async () => {
    const root = await tempRoot(),
      start = join(root, "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l");
    await mkdir(start, { recursive: true });
    expect(frameworkDir(start)).toBe(start);
    expect(frameworkBackendPaths(start)).toBeNull();
  });
});
