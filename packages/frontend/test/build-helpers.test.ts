import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { navigationSpread, openapiArg, writeOpenApiDocument } from "../src/build-helpers.ts";
import { resolveConfig } from "../src/config.ts";

describe("navigationSpread", () => {
  it("passes the loader as the navigation source for island-less pages when enabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: true }),
    ).toEqual({ navigationSrc: "/assets/client.js" });
  });

  it("stays empty when navigation is disabled", () => {
    expect(
      navigationSpread({ islandCount: 0, loaderSrc: "/assets/client.js", navigation: false }),
    ).toEqual({});
  });

  it("stays empty for pages with islands (the loader script covers them)", () => {
    expect(
      navigationSpread({ islandCount: 2, loaderSrc: "/assets/client.js", navigation: true }),
    ).toEqual({});
  });

  it("stays empty when no loader was built", () => {
    expect(navigationSpread({ islandCount: 0, loaderSrc: undefined, navigation: true })).toEqual(
      {},
    );
  });
});

describe("openapiArg", () => {
  it("is null without the openapi setting and carries title and version with it", () => {
    expect(openapiArg(resolveConfig())).toBeNull();
    expect(openapiArg(resolveConfig({ openapi: { title: "API", version: "2" } }))).toEqual({
      title: "API",
      version: "2",
    });
  });
});

describe("writeOpenApiDocument", () => {
  it("writes the document to the default file name and records it", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["openapi.json"]);
    expect(notes).toEqual([]);
    expect(await readFile(join(root, "openapi.json"), "utf8")).toBe('{\n  "openapi": "3.1.0"\n}\n');
  });

  it("honors an explicit file name", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: "spec.json",
      notes: [],
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["spec.json"]);
  });

  it("leaves a note instead of a file when there is no document", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: null,
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual([]);
    expect(notes).toEqual(["openapi output was skipped: the app has no endpoints"]);
  });
});
