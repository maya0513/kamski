import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import {
  prepareWorkDir,
  restoreCloudflareState,
  stashCloudflareDir,
  writeCloudflareOutput,
} from "./server/cloudflare-files.ts";
import { resolveConfig, type KamskiConfig } from "@kamski-js/frontend/internal";
import { copyFixture, here } from "./fixture.test-helpers.ts";

const config: KamskiConfig = resolveConfig({ title: "cf test" });

describe("writeCloudflareOutput", () => {
  it("creates the output directory recursively and writes the worker and cf files", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, "deep", ".kamski");
    await writeCloudflareOutput({
      assetsSourceDir: join(base, "missing-dist"),
      config,
      hasError: false,
      hasNotfound: false,
      pages: ["/"],
      root: "/x/My App",
      workDir,
    });
    const workerSource = await readFile(
      join(workDir, "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerSource).toContain("hasNotfound: false");
    const cfConfig = await readFile(
      join(workDir, "internal", "cloudflare", "cloudflare.config.ts"),
      "utf8",
    );
    expect(cfConfig).toContain('name: "my-app"');
    expect(cfConfig).toContain("ASSETS: bindings.assets()");
    const wranglerConfig = await readFile(
      join(workDir, "internal", "cloudflare", "wrangler.config.ts"),
      "utf8",
    );
    expect(wranglerConfig).toContain('assetsDirectory: "assets"');
    const pkg = JSON.parse(
      await readFile(join(workDir, "internal", "cloudflare", "package.json"), "utf8"),
    ) as {
      name: string;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("my-app");
    expect(pkg.devDependencies).toEqual({ cf: "^1.1.0", wrangler: "^4.173.1" });
    const wranglerJsonc = await readFile(
      join(workDir, "internal", "cloudflare", "wrangler.jsonc"),
      "utf8",
    );
    expect(wranglerJsonc).toContain('"name": "my-app"');
    expect(wranglerJsonc).toContain('"main": "worker.ts"');
    expect(wranglerJsonc).toContain('"directory": "assets"');
    expect(wranglerJsonc).toContain('"binding": "ASSETS"');
    expect(wranglerJsonc).toContain('"run_worker_first": true');
    expect(wranglerJsonc).not.toContain("nodejs_compat");
    expect(existsSync(join(workDir, "internal", "cloudflare", "assets"))).toBe(true);
  });

  it("rejects when the worker entry cannot be written", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(join(workDir, "internal", "cloudflare", "worker.ts"), { recursive: true });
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
    await mkdir(join(workDir, "internal", "cloudflare", "cloudflare.config.ts"), {
      recursive: true,
    });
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
    const app = await copyFixture("mini-cf");
    const result = await buildApp(app);
    const workerSource = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerSource).toContain("createWorker");
    expect(workerSource).toContain('import * as entry from "../server/entry-server.js";');
    expect(workerSource).toContain('"/live"');
    expect(workerSource).toContain('"title":"mini-cf"');
    expect(workerSource).toContain("hasNotfound: true");
    const entryTypes = await readFile(
      join(app, ".kamski", "internal", "server", "entry-server.d.ts"),
      "utf8",
    );
    expect(entryTypes).toContain("ServerEntryModule");
    expect(entryTypes).toContain(
      'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    );
    const cfConfig = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "cloudflare.config.ts"),
      "utf8",
    );
    expect(cfConfig).toContain('name: "app"');
    expect(cfConfig).toContain('entrypoint: "worker.ts"');
    expect(cfConfig).toContain("runWorkerFirst: true");
    const wranglerConfig = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "wrangler.config.ts"),
      "utf8",
    );
    expect(wranglerConfig).toContain('assetsDirectory: "assets"');
    const wranglerJsonc = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "wrangler.jsonc"),
      "utf8",
    );
    expect(wranglerJsonc).toContain('"name": "app"');
    expect(wranglerJsonc).toContain('"compatibility_date": "2025-01-01"');
    const copiedIndex = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "assets", "index.html"),
      "utf8",
    );
    expect(copiedIndex).toBe(await readFile(join(app, "dist", "index.html"), "utf8"));
    const copiedHeaders = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "assets", "_headers"),
      "utf8",
    );
    expect(copiedHeaders).toBe(await readFile(join(app, "dist", "_headers"), "utf8"));
    const cfPkg = JSON.parse(
      await readFile(join(app, ".kamski", "internal", "cloudflare", "package.json"), "utf8"),
    ) as { name: string; devDependencies: Record<string, string> };
    expect(cfPkg.name).toBe("app");
    expect(cfPkg.devDependencies).toEqual({ cf: "^1.1.0", wrangler: "^4.173.1" });
    expect(result.written.every((file) => !file.includes("cloudflare"))).toBe(true);
    expect(result.written).toContain("dist/index.html");
  }, 60_000);

  it("generates worker output for an app that uses load", async () => {
    const app = await copyFixture("mini-static");
    const result = await buildApp(app);
    expect(result.notes).not.toContain(
      "cloudflare output was skipped: apps using endpoints or load are not supported on Cloudflare Workers yet (Node only)",
    );
    const workerSource = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerSource).toContain("createWorker");
  }, 60_000);

  it("records hasNotfound: false for an app without a 404 page", async () => {
    const app = await copyFixture("mini-plain");
    await buildApp(app);
    const workerSource = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerSource).toContain("hasNotfound: false");
  }, 60_000);
});

async function seedCloudflareDir(workDir: string): Promise<string> {
  const dir = join(workDir, "internal", "cloudflare");
  await mkdir(join(dir, "node_modules"), { recursive: true });
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(join(dir, "worker.ts"), "STALE");
  await writeFile(join(dir, "wrangler.jsonc"), "STALE");
  await writeFile(join(dir, "assets", "stale.txt"), "STALE");
  await writeFile(join(dir, ".dev.vars"), "APP_SECRET=kept\n");
  await writeFile(join(dir, "package-lock.json"), "{}");
  await writeFile(join(dir, "node_modules", "marker.txt"), "installed");
  return dir;
}

describe("cloudflare tool state preservation", () => {
  it("returns null when there is nothing to stash", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await mkdir(workDir, { recursive: true });
    expect(await stashCloudflareDir(workDir)).toBeNull();
    expect(await prepareWorkDir(workDir)).toBeNull();
  });

  it("restores tool state around regeneration without reviving stale generated files", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    const dir = await seedCloudflareDir(workDir);
    const stash = await stashCloudflareDir(workDir);
    expect(stash).not.toBeNull();
    expect(existsSync(dir)).toBe(false);
    await writeCloudflareOutput({
      config,
      hasError: false,
      hasNotfound: false,
      pages: ["/"],
      root: "/x/app",
      stash,
      workDir,
    });
    const workerSource = await readFile(join(dir, "worker.ts"), "utf8");
    expect(workerSource).not.toBe("STALE");
    expect(workerSource).toContain("createWorker");
    const wranglerJsonc = await readFile(join(dir, "wrangler.jsonc"), "utf8");
    expect(wranglerJsonc).not.toBe("STALE");
    expect(wranglerJsonc).toContain('"name": "app"');
    expect(existsSync(join(dir, "assets", "stale.txt"))).toBe(false);
    expect(await readFile(join(dir, ".dev.vars"), "utf8")).toBe("APP_SECRET=kept\n");
    expect(await readFile(join(dir, "package-lock.json"), "utf8")).toBe("{}");
    expect(await readFile(join(dir, "node_modules", "marker.txt"), "utf8")).toBe("installed");
    expect(existsSync(join(base, ".kamski-cloudflare-stash"))).toBe(false);
  });

  it("reuses a stash left behind by an interrupted run", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await seedCloudflareDir(workDir);
    const first = await stashCloudflareDir(workDir);
    const second = await stashCloudflareDir(workDir);
    expect(second).toBe(first);
    await restoreCloudflareState(workDir, second);
    expect(
      await readFile(join(workDir, "internal", "cloudflare", "node_modules", "marker.txt"), "utf8"),
    ).toBe("installed");
  });

  it("replaces an older stash when a newer cloudflare dir exists", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    const dir = await seedCloudflareDir(workDir);
    await stashCloudflareDir(workDir);
    await mkdir(join(dir, "node_modules"), { recursive: true });
    await writeFile(join(dir, "node_modules", "marker.txt"), "newer");
    const stash = await stashCloudflareDir(workDir);
    await restoreCloudflareState(workDir, stash);
    expect(await readFile(join(dir, "node_modules", "marker.txt"), "utf8")).toBe("newer");
  });

  it("treats a null or emptied stash as nothing to restore", async () => {
    const base = await mkdtemp(join(here, ".tmp-"));
    const workDir = join(base, ".kamski");
    await restoreCloudflareState(workDir, null);
    const stash = join(base, ".kamski-cloudflare-stash");
    await mkdir(stash, { recursive: true });
    await restoreCloudflareState(workDir, stash);
    expect(existsSync(stash)).toBe(false);
    expect(existsSync(join(workDir, "internal", "cloudflare"))).toBe(false);
  });

  it("keeps installed cf tooling across a rebuild", async () => {
    const app = await copyFixture("mini-cf");
    await buildApp(app);
    const dir = join(app, ".kamski", "internal", "cloudflare");
    await mkdir(join(dir, "node_modules"), { recursive: true });
    await writeFile(join(dir, "node_modules", "marker.txt"), "installed");
    await buildApp(app);
    expect(await readFile(join(dir, "node_modules", "marker.txt"), "utf8")).toBe("installed");
    expect(existsSync(join(dir, "cloudflare.config.ts"))).toBe(true);
    expect(existsSync(join(dir, "wrangler.jsonc"))).toBe(true);
    expect(existsSync(join(dir, "assets", "index.html"))).toBe(true);
    expect(existsSync(join(app, ".kamski-cloudflare-stash"))).toBe(false);
  }, 60_000);
});

function jobsModuleSource(cron: string, maxAttempts: number): string {
  return [
    'import { defineJobs } from "@kamski-js/frontend";',
    'import { v } from "@kamski-js/validation";',
    "export const jobs = defineJobs({",
    `  jobs: { tick: { handler: () => {}, maxAttempts: ${maxAttempts}, payload: v.null() } },`,
    `  schedules: [{ cron: "${cron}", job: "tick", payload: null, timeZone: "UTC" }],`,
    "});",
    "",
  ].join("\n");
}

describe("cron triggers generated from declared schedules", () => {
  it("generates one trigger per distinct expression from defineJobs schedules", async () => {
    const app = await copyFixture("mini-cf");
    await writeFile(
      join(app, "kamski.server.ts"),
      [
        'import { defineJobs, defineServer } from "@kamski-js/frontend";',
        'import { v } from "@kamski-js/validation";',
        "export interface AppCtx { done: string[] }",
        "export function createCtx(): AppCtx { return { done: [] }; }",
        "const jobs = defineJobs({",
        "  jobs: {",
        "    tick: { handler: (ctx: AppCtx) => { ctx.done.push('tick'); }, payload: v.null() },",
        "    tock: { handler: (ctx: AppCtx) => { ctx.done.push('tock'); }, payload: v.null() },",
        "  },",
        "  schedules: [",
        '    { cron: "0 9 * * 0", job: "tick", payload: null, timeZone: "UTC" },',
        '    { cron: "0 9 * * 7", job: "tock", payload: null, timeZone: "UTC" },',
        '    { cron: "0 9 * * 0", job: "tock", payload: null, timeZone: "UTC" },',
        '    { cron: "30 10 * * 1", job: "tick", payload: null, timeZone: "UTC" },',
        "  ],",
        "});",
        "export default defineServer<AppCtx>({ createCtx, jobs });",
        "",
      ].join("\n"),
    );
    await buildApp(app);
    const dir = join(app, ".kamski", "internal", "cloudflare");
    const wranglerJsonc = await readFile(join(dir, "wrangler.jsonc"), "utf8");
    const parsed: unknown = JSON.parse(wranglerJsonc.slice(wranglerJsonc.indexOf("{")));
    expect(parsed).toMatchObject({ triggers: { crons: ["0 9 * * 1", "30 10 * * 2"] } });
    const cfConfig = await readFile(join(dir, "cloudflare.config.ts"), "utf8");
    expect(cfConfig.match(/triggers\.scheduled/gu)).toHaveLength(2);
    expect(cfConfig).toContain('triggers.scheduled({ schedule: "0 9 * * 1" })');
    expect(cfConfig).toContain('triggers.scheduled({ schedule: "30 10 * * 2" })');
  }, 60_000);

  it("reads schedules and retries from the workers bundle when a variant replaces the jobs module", async () => {
    const app = await copyFixture("mini-workers");
    await writeFile(join(app, "lib", "jobs.ts"), jobsModuleSource("0 9 * * 1", 2));
    await writeFile(join(app, "lib", "jobs.workers.ts"), jobsModuleSource("30 10 * * 2", 4));
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig } from "@kamski-js/frontend";',
        'export default defineConfig({ cloudflare: { queueBindings: ["JOBS"] }, title: "mini-workers" });',
        "",
      ].join("\n"),
    );
    await writeFile(
      join(app, "kamski.server.ts"),
      [
        'import { defineServer } from "@kamski-js/frontend";',
        'import { marker } from "./lib/kernel.ts";',
        'import { jobs } from "./lib/jobs.ts";',
        "export interface AppCtx { marker: string }",
        "export function createCtx(): AppCtx { return { marker }; }",
        "export default defineServer<AppCtx>({ createCtx, jobs });",
        "",
      ].join("\n"),
    );
    await buildApp(app);
    const dir = join(app, ".kamski", "internal", "cloudflare");
    const wranglerJsonc = await readFile(join(dir, "wrangler.jsonc"), "utf8");
    const parsed: unknown = JSON.parse(wranglerJsonc.slice(wranglerJsonc.indexOf("{")));
    expect(parsed).toMatchObject({
      queues: { consumers: [{ max_retries: 3 }] },
      triggers: { crons: ["30 10 * * 3"] },
    });
    expect(wranglerJsonc).not.toContain("0 9 * * 2");
  }, 60_000);

  it("fails the build when the workers bundle cannot be read for its schedules", async () => {
    const app = await copyFixture("mini-workers");
    await writeFile(
      join(app, "lib", "kernel.workers.ts"),
      'throw new Error("workers variant exploded");\nexport const marker: string = "unreachable";\n',
    );
    await expect(buildApp(app)).rejects.toThrow(
      "cannot read the job schedules from the workers server bundle",
    );
  }, 60_000);
});
