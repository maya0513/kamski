import { cp, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build.ts";
import { writeCloudflareOutput } from "../src/cloudflare-files.ts";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";

const here = import.meta.dirname;
const miniV05 = join(here, "fixtures", "mini-v05");
const config: KamskiConfig = resolveConfig({ title: "cf test" });

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("writeCloudflareOutput", () => {
  it("creates the output directory recursively and writes both files", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, "deep", ".kamski");
    await writeCloudflareOutput({
      apis: ["/api/echo"],
      config,
      hasNotfound: false,
      pages: ["/"],
      root: "/x/My App",
      workDir,
    });
    const workerSource = await readFile(join(workDir, "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("hasNotfound: false");
    const wrangler = JSON.parse(
      await readFile(join(workDir, "cloudflare", "wrangler.jsonc"), "utf8"),
    ) as { name: string };
    expect(wrangler.name).toBe("my-app");
  });

  it("rejects when the worker entry cannot be written", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(join(workDir, "cloudflare", "worker.ts"), { recursive: true });
    await expect(
      writeCloudflareOutput({
        apis: [],
        config,
        hasNotfound: false,
        pages: [],
        root: "/x/app",
        workDir,
      }),
    ).rejects.toThrow();
  });

  it("rejects when the wrangler config cannot be written", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(join(workDir, "cloudflare", "wrangler.jsonc"), { recursive: true });
    await expect(
      writeCloudflareOutput({
        apis: [],
        config,
        hasNotfound: false,
        pages: [],
        root: "/x/app",
        workDir,
      }),
    ).rejects.toThrow();
  });
});

describe("buildApp cloudflare generation", () => {
  it("generates the worker entry and wrangler config without changing dist output", async () => {
    const app = await copyFixture(miniV05);
    const result = await buildApp(app);
    const workerSource = await readFile(join(app, ".kamski", "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("createWorker");
    expect(workerSource).toContain('import * as entry from "../server/entry-server.js";');
    expect(workerSource).toContain('"/live"');
    expect(workerSource).toContain('"/api/echo"');
    expect(workerSource).toContain('"title":"mini-v05"');
    expect(workerSource).toContain("hasNotfound: true");
    const apisMatch = /apis: (?<apis>\[[^\]]*\])/u.exec(workerSource);
    const apis = JSON.parse(apisMatch?.groups?.apis ?? "[]") as string[];
    expect(apis.toSorted()).toEqual(["/api/echo", "/api/live", "/api/submit"]);
    const wrangler = JSON.parse(
      await readFile(join(app, ".kamski", "cloudflare", "wrangler.jsonc"), "utf8"),
    ) as { name: string; main: string; assets: Record<string, unknown> };
    expect(wrangler.name).toBe("app");
    expect(wrangler.main).toBe("worker.ts");
    expect(wrangler.assets).toEqual({
      binding: "ASSETS",
      directory: "../../dist",
      html_handling: "none",
      run_worker_first: true,
    });
    expect(result.written.every((file) => !file.includes("cloudflare"))).toBe(true);
    expect(result.written).toContain("dist/index.html");
  }, 60_000);

  it("records hasNotfound: false for an app without a 404 page", async () => {
    const app = await copyFixture(join(here, "fixtures", "mini-plain"));
    await buildApp(app);
    const workerSource = await readFile(join(app, ".kamski", "cloudflare", "worker.ts"), "utf8");
    expect(workerSource).toContain("hasNotfound: false");
  }, 60_000);
});
