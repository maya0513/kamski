import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { checkAppClient } from "./build/check-client.ts";
import { copyFixture } from "./fixture.test-helpers.ts";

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

  it("follows validation message overrides in the dictionaries", async () => {
    const app = await copyFixture("mini-i18n");
    await mkdir(join(app, "endpoints"), { recursive: true });
    await writeFile(
      join(app, "endpoints", "echo.ts"),
      [
        'import { defineEndpoint } from "@kamski-js/backend";',
        'import { v } from "@kamski-js/validation";',
        "export default defineEndpoint(",
        '  { auth: "public", input: { body: v.object({ text: v.string() }) }, invalidates: [], method: "POST", output: v.object({ text: v.string() }), path: "/api/echo" },',
        "  async ({ body }) => body,",
        ");",
        "",
      ].join("\n"),
    );
    const jaFile = join(app, "messages", "ja.ts");
    const ja = await readFile(jaFile, "utf8");
    await writeFile(
      jaFile,
      ja.replace(
        '  missing: "見つかりません",',
        '  missing: "見つかりません",\n  "validation.required": "{field} は必須です",',
      ),
    );
    await buildApp(app);
    expect(await checkAppClient(app)).toEqual({
      fresh: true,
      message: "generated client is fresh",
    });
    await writeFile(
      jaFile,
      (await readFile(jaFile, "utf8")).replace("{field} は必須です", "{field} が必要です"),
    );
    const stale = await checkAppClient(app);
    expect(stale.fresh).toBe(false);
  }, 60_000);

  it("reports fresh for an app without endpoints", async () => {
    const app = await copyFixture("mini-plain");
    expect(await checkAppClient(app)).toEqual({
      fresh: true,
      message: "generated client is fresh: the app declares no endpoints",
    });
  }, 60_000);
});
