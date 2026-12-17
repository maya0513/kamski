import { mkdir, mkdtemp, readFile, readlink, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import {
  frameworkCloudflarePath,
  linkOrCopyTree,
  prepareWorkDir,
  restoreCloudflareState,
  writeCloudflareOutput,
} from "../src/server/cloudflare-files.ts";
import { here } from "./fixture-helpers.ts";

describe("frameworkCloudflarePath", () => {
  it("resolves the frontend cloudflare module", () => {
    expect(
      frameworkCloudflarePath().endsWith(join("frontend", "src", "server", "cloudflare.ts")),
    ).toBe(true);
  });

  it("resolves below a framework root directory", async () => {
    const root = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(root, "index.js"), "");
    await mkdir(join(root, "client"), { recursive: true });
    await writeFile(join(root, "client", "client.js"), "");
    await mkdir(join(root, "server"), { recursive: true });
    await writeFile(join(root, "server", "cloudflare.js"), "");
    expect(frameworkCloudflarePath(root)).toBe(join(root, "server", "cloudflare.js"));
    await writeFile(join(root, "server", "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(root)).toBe(join(root, "server", "cloudflare.ts"));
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

describe("linkOrCopyTree", () => {
  it("hardlinks regular files and dereferences symlinks", async () => {
    const root = await mkdtemp(join(here, ".tmp-")),
      source = join(root, "dist"),
      target = join(root, "assets");
    await mkdir(join(source, "posts", "1"), { recursive: true });
    await mkdir(join(source, "empty"), { recursive: true });
    await writeFile(join(source, "index.html"), "<h1>home</h1>");
    await writeFile(join(source, "posts", "1", "index.html"), "<h1>post</h1>");
    await symlink(join(source, "index.html"), join(source, "alias.html"));
    await symlink(join(source, "posts"), join(source, "posts-link"));
    await linkOrCopyTree(source, target);
    expect((await stat(join(target, "index.html"))).ino).toBe(
      (await stat(join(source, "index.html"))).ino,
    );
    expect((await stat(join(target, "posts", "1", "index.html"))).ino).toBe(
      (await stat(join(source, "posts", "1", "index.html"))).ino,
    );
    expect(await readFile(join(target, "alias.html"), "utf8")).toBe("<h1>home</h1>");
    expect(await readFile(join(target, "posts-link", "1", "index.html"), "utf8")).toBe(
      "<h1>post</h1>",
    );
    expect((await stat(join(target, "empty"))).isDirectory()).toBe(true);
  });
  it("copies when linking fails, as across filesystems", async () => {
    const root = await mkdtemp(join(here, ".tmp-")),
      source = join(root, "dist"),
      target = join(root, "assets");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "index.html"), "<h1>home</h1>");
    await linkOrCopyTree(source, target, async () => {
      await Promise.resolve();
      throw new Error("EXDEV: cross-device link not permitted");
    });
    expect(await readFile(join(target, "index.html"), "utf8")).toBe("<h1>home</h1>");
    expect((await stat(join(target, "index.html"))).ino).not.toBe(
      (await stat(join(source, "index.html"))).ino,
    );
  });
});

describe("writeCloudflareOutput og image", () => {
  it("embeds the declared fonts and the resvg module beside the worker", async () => {
    const root = await mkdtemp(join(here, ".tmp-")),
      workDir = join(root, ".kamski");
    await writeFile(join(root, "font.ttf"), "font-bytes");
    await writeCloudflareOutput({
      config: resolveConfig({ ogImage: { fonts: ["font.ttf"] } }),
      hasError: false,
      hasNotfound: false,
      pages: ["/"],
      root,
      workDir,
    });
    const dir = join(workDir, "internal", "cloudflare"),
      worker = await readFile(join(dir, "worker.ts"), "utf8");
    expect(worker).toContain("createOgImageRenderer");
    expect(worker).toContain(Buffer.from("font-bytes").toString("base64"));
    expect(worker).toContain('from "./og-resvg.mjs"');
    expect(await readFile(join(dir, "og-resvg.mjs"), "utf8")).toContain("initWasm");
    expect((await stat(join(dir, "og-resvg.wasm"))).size).toBeGreaterThan(1_000_000);
    expect(await readFile(join(dir, "og-resvg.d.mts"), "utf8")).toContain("export const Resvg");
    expect(await readFile(join(dir, "og-wasm.d.ts"), "utf8")).toContain('declare module "*.wasm"');
  });
});
