import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildManifestPath, loadBuiltApp } from "@kamski-js/frontend/internal";

import { startServer } from "@kamski-js/frontend/node";
import { builtFixture, copyFixture } from "./fixture.test-helpers.ts";

describe("loadBuiltApp", () => {
  it("loads the manifest and entry written by buildApp", async () => {
    const app = await builtFixture("mini");
    const loaded = await loadBuiltApp(app);
    expect(loaded.pages).toContain("/");
    expect(loaded.feedPaths).toEqual([]);
    expect(loaded.staticHeaderRules).toEqual([]);
    expect(loaded.hasError).toBe(false);
    expect(loaded.hasNotfound).toBe(true);
    expect(loaded.config.outDir).toBe("dist");
    expect(typeof loaded.entry.renderAll).toBe("function");
  }, 60_000);

  it("rejects an app that has not been built, naming the remedy", async () => {
    const app = await copyFixture("mini");
    await expect(loadBuiltApp(app)).rejects.toThrow("no usable build output");
    await expect(startServer(app, { port: 0 })).rejects.toThrow("run `kamski build` first");
  }, 60_000);

  it("rejects a missing, unreadable, or unsupported manifest", async () => {
    const app = await builtFixture("mini");
    const manifestFile = buildManifestPath(app);
    const original = await readFile(manifestFile, "utf8");
    await rm(manifestFile);
    await expect(loadBuiltApp(app)).rejects.toThrow("build-manifest.json is missing or unreadable");
    await writeFile(manifestFile, "not json");
    await expect(loadBuiltApp(app)).rejects.toThrow("build-manifest.json is missing or unreadable");
    await writeFile(manifestFile, JSON.stringify({ version: 3 }));
    await expect(loadBuiltApp(app)).rejects.toThrow(
      "build-manifest.json has an unsupported version",
    );
    await writeFile(manifestFile, JSON.stringify(null));
    await expect(loadBuiltApp(app)).rejects.toThrow(
      "build-manifest.json has an unsupported version",
    );
    await writeFile(manifestFile, original);
    await expect(loadBuiltApp(app)).resolves.toBeDefined();
  }, 60_000);

  it("rejects malformed manifest fields", async () => {
    const app = await builtFixture("mini");
    const manifestFile = buildManifestPath(app);
    const base = JSON.parse(await readFile(manifestFile, "utf8")) as Record<string, unknown>;
    const malformed: Record<string, unknown>[] = [
      { ...base, config: "nope" },
      { ...base, feedPaths: "/feed.xml" },
      { ...base, feedPaths: [1] },
      { ...base, pages: "/" },
      { ...base, pages: [1] },
      { ...base, hasError: "yes" },
      { ...base, hasNotfound: 0 },
      { ...base, staticHeaderRules: [{ pattern: "/*", headers: [], detach: "x" }] },
    ];
    const checkMalformed = async (index: number): Promise<void> => {
      if (index >= malformed.length) {
        return;
      }
      await writeFile(manifestFile, JSON.stringify(malformed[index]));
      await expect(loadBuiltApp(app)).rejects.toThrow("build-manifest.json is malformed");
      await checkMalformed(index + 1);
    };
    await checkMalformed(0);
  }, 60_000);

  it("rejects a manifest whose config does not validate", async () => {
    const app = await builtFixture("mini");
    const manifestFile = buildManifestPath(app);
    const base = JSON.parse(await readFile(manifestFile, "utf8")) as Record<string, unknown>;
    await writeFile(manifestFile, JSON.stringify({ ...base, config: { outDir: "../outside" } }));
    await expect(loadBuiltApp(app)).rejects.toThrow("build-manifest.json config does not resolve");
  }, 60_000);

  it("rejects a build output whose server entry is missing", async () => {
    const app = await builtFixture("mini");
    await rm(join(app, ".kamski", "internal", "server", "entry-server.js"));
    await expect(loadBuiltApp(app)).rejects.toThrow("server/entry-server.js is missing");
  }, 60_000);
});
