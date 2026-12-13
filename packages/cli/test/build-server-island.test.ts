import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { copyFixture } from "./fixture-helpers.ts";

describe("buildApp SSR islands", () => {
  it("ships island assets used only by SSR pages", async () => {
    const app = await copyFixture("mini-server-island");
    const result = await buildApp(app);
    expect(result.skipped).toEqual(["/live"]);
    expect(result.written).toContain(join("dist", "assets", "client.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Panel.js"));
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("static home");
    expect(home).not.toContain("client.js");
  }, 60_000);
});
