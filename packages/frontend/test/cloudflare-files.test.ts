import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { frameworkCloudflarePath } from "../src/server/cloudflare-files.ts";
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
