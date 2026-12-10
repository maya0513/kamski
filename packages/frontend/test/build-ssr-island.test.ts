import { cp, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";

const here = import.meta.dirname;

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("buildApp SSR islands", () => {
  it("ships island assets used only by SSR pages", async () => {
    const app = await copyFixture(join(here, "fixtures", "mini-ssr-island"));
    const result = await buildApp(app);
    expect(result.skipped).toEqual(["/live"]);
    expect(result.written).toContain(join("dist", "assets", "client.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Panel.js"));
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("static home");
    expect(home).not.toContain("client.js");
  }, 60_000);
});
