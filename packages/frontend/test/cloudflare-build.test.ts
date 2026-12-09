import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { writeCloudflareOutput } from "../src/server/cloudflare-files.ts";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";

const here = import.meta.dirname;
const miniStatic = join(here, "fixtures", "mini-static");
const miniCf = join(here, "fixtures", "mini-cf");
const config: KamskiConfig = resolveConfig({ title: "cf test" });

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("writeCloudflareOutput", () => {
  it("creates the output directory recursively and writes the worker and cf files", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, "deep", ".kamski");
    await writeCloudflareOutput({
      config,
      hasError: false,
      hasNotfound: false,
      pages: ["/"],
      root: "/x/My App",
      workDir,
    });
    const workerSource = await readFile(join(workDir, "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("hasNotfound: false");
    const cfConfig = await readFile(join(workDir, "cloudflare", "cloudflare.config.ts"), "utf8");
    expect(cfConfig).toContain('name: "my-app"');
    expect(cfConfig).toContain("ASSETS: bindings.assets()");
    const wranglerConfig = await readFile(
      join(workDir, "cloudflare", "wrangler.config.ts"),
      "utf8",
    );
    expect(wranglerConfig).toContain('assetsDirectory: "../../dist"');
    const pkg = JSON.parse(await readFile(join(workDir, "cloudflare", "package.json"), "utf8")) as {
      name: string;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("my-app");
    expect(pkg.devDependencies).toEqual({ cf: "^1.0.0", wrangler: "^4.172.1" });
    expect(existsSync(join(workDir, "cloudflare", "wrangler.jsonc"))).toBe(false);
  });

  it("rejects when the worker entry cannot be written", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(join(workDir, "cloudflare", "worker.ts"), { recursive: true });
    await expect(
      writeCloudflareOutput({
        config,
        hasError: false,
        hasNotfound: false,
        pages: [],
        root: "/x/app",
        workDir,
      }),
    ).rejects.toThrow();
  });

  it("rejects when the cloudflare config cannot be written", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(join(workDir, "cloudflare", "cloudflare.config.ts"), { recursive: true });
    await expect(
      writeCloudflareOutput({
        config,
        hasError: false,
        hasNotfound: false,
        pages: [],
        root: "/x/app",
        workDir,
      }),
    ).rejects.toThrow();
  });
});

describe("buildApp cloudflare generation", () => {
  it("generates the worker entry and cf config without changing dist output", async () => {
    const app = await copyFixture(miniCf);
    const result = await buildApp(app);
    const workerSource = await readFile(join(app, ".kamski", "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("createWorker");
    expect(workerSource).toContain('import * as entry from "../server/entry-server.js";');
    expect(workerSource).toContain('"/live"');
    expect(workerSource).toContain('"title":"mini-cf"');
    expect(workerSource).toContain("hasNotfound: true");
    const entryTypes = await readFile(join(app, ".kamski", "server", "entry-server.d.ts"), "utf8");
    expect(entryTypes).toContain("ServerEntryModule");
    expect(entryTypes).toContain(
      'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    );
    const cfConfig = await readFile(
      join(app, ".kamski", "cloudflare", "cloudflare.config.ts"),
      "utf8",
    );
    expect(cfConfig).toContain('name: "app"');
    expect(cfConfig).toContain('entrypoint: "worker.ts"');
    expect(cfConfig).toContain("runWorkerFirst: true");
    const wranglerConfig = await readFile(
      join(app, ".kamski", "cloudflare", "wrangler.config.ts"),
      "utf8",
    );
    expect(wranglerConfig).toContain('assetsDirectory: "../../dist"');
    const cfPkg = JSON.parse(
      await readFile(join(app, ".kamski", "cloudflare", "package.json"), "utf8"),
    ) as { name: string; devDependencies: Record<string, string> };
    expect(cfPkg.name).toBe("app");
    expect(cfPkg.devDependencies).toEqual({ cf: "^1.0.0", wrangler: "^4.172.1" });
    expect(existsSync(join(app, ".kamski", "cloudflare", "wrangler.jsonc"))).toBe(false);
    expect(result.written.every((file) => !file.includes("cloudflare"))).toBe(true);
    expect(result.written).toContain("dist/index.html");
  }, 60_000);

  it("generates worker output for an app that uses load", async () => {
    const app = await copyFixture(miniStatic);
    const result = await buildApp(app);
    expect(result.notes).not.toContain(
      "cloudflare output was skipped: apps using endpoints or load are not supported on Cloudflare Workers yet (Node only)",
    );
    const workerSource = await readFile(join(app, ".kamski", "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("createWorker");
  }, 60_000);

  it("records hasNotfound: false for an app without a 404 page", async () => {
    const app = await copyFixture(join(here, "fixtures", "mini-plain"));
    await buildApp(app);
    const workerSource = await readFile(join(app, ".kamski", "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("hasNotfound: false");
  }, 60_000);
});
