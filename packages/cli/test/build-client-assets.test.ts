import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { copyFixture } from "./fixture-helpers.ts";

describe("buildApp jsx configuration", () => {
  it("builds an app whose tsconfig does not configure jsx", async () => {
    const app = await copyFixture("mini");
    await writeFile(join(app, "tsconfig.json"), '{ "compilerOptions": { "noEmit": true } }\n');
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "index.html"));
  }, 60_000);
});

describe("buildApp client assets", () => {
  it("emits island modules with a default export and one shared preact chunk", async () => {
    const app = await copyFixture("mini");
    await buildApp(app);

    const islandPath = join(app, "dist", "assets", "islands", "Counter.js");
    const islandModule = (await import(pathToFileURL(islandPath).href)) as {
      default?: unknown;
    };
    expect(typeof islandModule.default).toBe("function");

    const assetFiles = await readdir(join(app, "dist", "assets"));
    const sharedChunks = assetFiles.filter(
      (file) => file.startsWith("shared-") && file.endsWith(".js"),
    );
    expect(sharedChunks.length).toBeGreaterThan(0);
    const clientJs = await readFile(join(app, "dist", "assets", "client.js"), "utf8");
    const islandJs = await readFile(islandPath, "utf8");
    const loaderChunks = sharedChunks.filter((file) => clientJs.includes(file));
    const loaderJs = (
      await Promise.all(
        loaderChunks.map(async (file) => readFile(join(app, "dist", "assets", file), "utf8")),
      )
    ).join("\n");
    const sharedByBoth = sharedChunks.filter(
      (file) => islandJs.includes(file) && (clientJs.includes(file) || loaderJs.includes(file)),
    );
    expect(sharedByBoth.length).toBeGreaterThan(0);
  }, 60_000);

  it("keeps @preact/signals out of the server bundle", async () => {
    const app = await copyFixture("mini-plain");
    await buildApp(app);
    const serverDir = join(app, ".kamski", "internal", "server");
    const files = (await readdir(serverDir)).filter((file) => file.endsWith(".js"));
    const parts = await Promise.all(
      files.map(async (file) => {
        const content = await readFile(join(serverDir, file), "utf8");
        return content;
      }),
    );
    const bundle = parts.join("\n");
    expect(bundle).not.toContain('from "@preact/signals"');
    expect(bundle).not.toContain("ReactiveTextNode");
  }, 60_000);
});

describe("buildApp trigger none islands", () => {
  it("emits client assets for hydrated islands and no asset for a trigger none island", async () => {
    const app = await copyFixture("mini-none-island");
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "assets", "client.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Counter.js"));
    expect(result.written).not.toContain(join("dist", "assets", "islands", "StaticNote.js"));
    expect(existsSync(join(app, "dist", "assets", "islands", "StaticNote.js"))).toBe(false);
    expect(await readdir(join(app, "dist", "assets", "islands"))).toEqual(["Counter.js"]);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("printed note");
    expect(home).toContain('data-kamski-island="Counter"');
    expect(home).not.toContain("StaticNote");
  }, 60_000);

  it("emits no client loader when every island declares trigger none", async () => {
    const app = await copyFixture("mini-none-island");
    const counter = join(app, "islands", "Counter.tsx");
    await writeFile(counter, (await readFile(counter, "utf8")).replace('"load"', '"none"'));
    const result = await buildApp(app);
    expect(result.written).not.toContain(join("dist", "assets", "client.js"));
    expect(result.written.some((file) => file.includes(join("assets", "islands")))).toBe(false);
    expect(existsSync(join(app, "dist", "assets"))).toBe(false);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("count 2");
    expect(home).toContain("printed note");
    expect(home).not.toContain("<script");
  }, 60_000);
});
