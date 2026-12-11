import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { collectBackendInputs } from "../src/build/backend-inputs.ts";
import { frameworkBackendPaths, frameworkDir } from "../src/build/framework-paths.ts";
import { resolveConfig } from "../src/config.ts";

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-inputs-"));
  return dir;
}

describe("frameworkDir", () => {
  it("does not climb more than four levels looking for the framework root", async () => {
    const base = await tempRoot(),
      start = join(base, "a", "b", "c", "d");
    await mkdir(start, { recursive: true });
    await writeFile(join(base, "index.ts"), "");
    expect(frameworkDir(start)).toBe(start);
  });

  it("requires both index.js and client/client.js for a compiled framework root", async () => {
    const base = await tempRoot(),
      mid = join(base, "mid"),
      start = join(mid, "sub");
    await mkdir(start, { recursive: true });
    await writeFile(join(base, "index.ts"), "");
    await writeFile(join(mid, "index.js"), "");
    expect(frameworkDir(start)).toBe(base);
  });

  it("does not treat a lone client directory as a compiled framework root", async () => {
    const base = await tempRoot(),
      mid = join(base, "mid");
    await mkdir(join(mid, "client"), { recursive: true });
    await writeFile(join(base, "index.ts"), "");
    await writeFile(join(mid, "index.js"), "");
    expect(frameworkDir(mid)).toBe(base);
  });

  it("does not treat client/client.js without index.js as a framework root", async () => {
    const base = await tempRoot(),
      mid = join(base, "mid");
    await mkdir(join(mid, "client"), { recursive: true });
    await writeFile(join(base, "index.ts"), "");
    await writeFile(join(mid, "client", "client.js"), "");
    expect(frameworkDir(mid)).toBe(base);
  });
});

describe("frameworkBackendPaths", () => {
  it("finds a source-layout backend two levels above the framework", async () => {
    const root = await tempRoot(),
      here = join(root, "pkg", "frontend"),
      backend = join(root, "backend");
    await mkdir(join(backend, "src", "routing"), { recursive: true });
    await writeFile(join(backend, "src", "routing", "route-table.ts"), "");
    expect(frameworkBackendPaths(here)).toEqual({
      dispatch: join(backend, "src", "endpoints", "dispatch.ts"),
      index: join(backend, "src", "index.ts"),
      routeTable: join(backend, "src", "routing", "route-table.ts"),
    });
  });

  it("prefers the compiled backend when source and dist are both present", async () => {
    const root = await tempRoot(),
      here = join(root, "pkg", "frontend"),
      backend = join(root, "backend");
    await mkdir(join(backend, "src", "routing"), { recursive: true });
    await writeFile(join(backend, "src", "routing", "route-table.ts"), "");
    await mkdir(join(backend, "dist", "routing"), { recursive: true });
    await writeFile(join(backend, "dist", "routing", "route-table.js"), "");
    expect(frameworkBackendPaths(here)).toEqual({
      dispatch: join(backend, "dist", "index.js"),
      index: join(backend, "dist", "index.js"),
      routeTable: join(backend, "dist", "routing", "route-table.js"),
    });
  });

  it("finds a compiled backend under the @kamski-js scope three levels up", async () => {
    const root = await tempRoot(),
      here = join(root, "a", "b", "c"),
      backend = join(root, "@kamski-js", "backend");
    await mkdir(join(backend, "dist", "routing"), { recursive: true });
    await writeFile(join(backend, "dist", "routing", "route-table.js"), "");
    expect(frameworkBackendPaths(here)).toEqual({
      dispatch: join(backend, "dist", "index.js"),
      index: join(backend, "dist", "index.js"),
      routeTable: join(backend, "dist", "routing", "route-table.js"),
    });
  });
});

describe("collectBackendInputs", () => {
  it("collects only TypeScript endpoint files", async () => {
    const root = await tempRoot(),
      endpointsDir = join(root, "endpoints"),
      here = join(root, "pkg", "frontend"),
      backend = join(root, "backend");
    await mkdir(endpointsDir, { recursive: true });
    await writeFile(join(endpointsDir, "a.ts"), "");
    await writeFile(join(endpointsDir, "b.md"), "");
    await mkdir(join(backend, "src", "routing"), { recursive: true });
    await writeFile(join(backend, "src", "routing", "route-table.ts"), "");
    const inputs = await collectBackendInputs(root, resolveConfig(), here);
    expect(inputs.endpointsFiles).toEqual(["a.ts"]);
    expect(inputs.backend?.routeTable).toBe(join(backend, "src", "routing", "route-table.ts"));
  });
});
