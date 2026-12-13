import { mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  frameworkCloudflarePath,
  prepareWorkDir,
  restoreCloudflareState,
} from "../src/server/cloudflare-files.ts";
import { here } from "./fixture-helpers.ts";

describe("frameworkCloudflarePath", () => {
  it("resolves the framework cloudflare module next to the framework", async () => {
    const withTs = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(withTs, "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(withTs)).toBe(join(withTs, "cloudflare.ts"));
    const withoutTs = await mkdtemp(join(here, ".tmp-"));
    expect(frameworkCloudflarePath(withoutTs)).toBe(join(withoutTs, "cloudflare.js"));
    expect(frameworkCloudflarePath()).toBe(join(here, "..", "src", "server", "cloudflare.ts"));
  });

  it("resolves the cloudflare module below a framework root directory", async () => {
    const root = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(root, "index.js"), "");
    await mkdir(join(root, "server"), { recursive: true });
    await writeFile(join(root, "server", "cloudflare.js"), "");
    expect(frameworkCloudflarePath(root)).toBe(join(root, "server", "cloudflare.js"));
    await writeFile(join(root, "server", "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(root)).toBe(join(root, "server", "cloudflare.ts"));
  });
  it("prefers a sibling cloudflare.js over the server directory module", async () => {
    const dir = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(dir, "cloudflare.js"), "");
    await writeFile(join(dir, "index.ts"), "");
    await mkdir(join(dir, "server"), { recursive: true });
    await writeFile(join(dir, "server", "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(dir)).toBe(join(dir, "cloudflare.js"));
  });
  it("prefers an existing sibling module in the given directory", async () => {
    const dir = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(dir, "cloudflare.js"), "");
    expect(frameworkCloudflarePath(dir)).toBe(join(dir, "cloudflare.js"));
    await writeFile(join(dir, "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(dir)).toBe(join(dir, "cloudflare.ts"));
  });
});

describe("cloudflare directory stash and restore", () => {
  it("keeps relative symlinks inside restored entries pointing at their targets", async () => {
    const root = await mkdtemp(join(here, ".tmp-")),
      workDir = join(root, ".kamski"),
      cloudflareDir = join(workDir, "internal", "cloudflare"),
      modulesDir = join(cloudflareDir, "node_modules");
    await mkdir(join(modulesDir, ".pnpm", "pkg"), { recursive: true });
    await writeFile(join(modulesDir, ".pnpm", "pkg", "index.js"), "export const value = 1;\n");
    await symlink(join(".pnpm", "pkg"), join(modulesDir, "pkg"));
    await writeFile(join(cloudflareDir, ".dev.vars"), "SECRET=value\n");
    const stash = await prepareWorkDir(workDir);
    await mkdir(cloudflareDir, { recursive: true });
    await restoreCloudflareState(workDir, stash);
    expect(await readlink(join(modulesDir, "pkg"))).toBe(join(".pnpm", "pkg"));
    expect(await readFile(join(modulesDir, "pkg", "index.js"), "utf8")).toContain("value = 1");
    expect(await readFile(join(cloudflareDir, ".dev.vars"), "utf8")).toBe("SECRET=value\n");
  });
});
