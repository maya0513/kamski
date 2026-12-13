import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { checkAppClient } from "../src/build/check-client.ts";
import { copyFixture } from "./fixture-helpers.ts";

describe("checkAppClient", () => {
  it("reports stale before a build and fresh after, without regenerating", async () => {
    const app = await copyFixture("mini-full");
    const before = await checkAppClient(app);
    expect(before.fresh).toBe(false);
    expect(before.message).toContain("is missing");

    await buildApp(app);
    const after = await checkAppClient(app);
    expect(after).toEqual({ fresh: true, message: "generated client is fresh" });

    const clientFile = join(app, ".kamski", "client.ts");
    await writeFile(clientFile, "// edited by hand\n");
    const stale = await checkAppClient(app);
    expect(stale.fresh).toBe(false);
    expect(stale.message).toContain("does not match the endpoint declarations");
    expect(await readFile(clientFile, "utf8")).toBe("// edited by hand\n");
  }, 60_000);

  it("reports fresh for an app without endpoints", async () => {
    const app = await copyFixture("mini-plain");
    expect(await checkAppClient(app)).toEqual({
      fresh: true,
      message: "generated client is fresh: the app declares no endpoints",
    });
  }, 60_000);
});
