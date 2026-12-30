import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { copyFixture, generatedTypeErrors, linkWorkspacePackages } from "./fixture.test-helpers.ts";

describe("buildApp markdown fixture", () => {
  it("builds markdown pages, named slots and route types", async () => {
    const app = await copyFixture("mini-markdown");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/guide/index.html");
    expect(result.written).toContain("dist/plain/index.html");

    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("<header><span>markdown header slot</span></header>");
    expect(home).toContain("<main><h1>markdown home</h1></main>");

    const guide = await readFile(join(app, "dist", "guide", "index.html"), "utf8");
    expect(guide).toContain("<title>markdown guide</title>");
    expect(guide).toContain('<meta name="description" content="guide page">');
    expect(guide).toContain("<h1>Guide</h1>");
    expect(guide).toContain("<table>");
    expect(guide).toContain("<footer>by maya</footer>");

    const plain = await readFile(join(app, "dist", "plain", "index.html"), "utf8");
    expect(plain).toContain("<title>mini-markdown</title>");
    expect(plain).toContain("<h1>Plain</h1>");
    expect(plain).not.toContain("<footer>");

    const post = await readFile(join(app, "dist", "blog", "one", "index.html"), "utf8");
    expect(post).toContain("post one / first");

    const types = await readFile(join(app, ".kamski", "types.d.ts"), "utf8");
    expect(types).toContain('declare module "@kamski-js/frontend/routes"');
    expect(types).toContain('"/blog/[slug]"');
    expect(types).toContain('"/blog/[slug]": { "slug": string };');
    expect(types).not.toContain("ApiPath");
  }, 60_000);

  it("rejects a markdown page that collides with a component page", async () => {
    const app = await copyFixture("mini-markdown");
    await writeFile(
      join(app, "routes", "guide.tsx"),
      "export default function Guide() { return null; }\n",
    );
    await expect(buildApp(app)).rejects.toThrow("duplicate route pattern /guide");
  }, 60_000);

  it("rejects dynamic markdown routes", async () => {
    const app = await copyFixture("mini-markdown");
    await writeFile(join(app, "routes", "[id].md"), "# hi\n");
    await expect(buildApp(app)).rejects.toThrow("markdown routes cannot be dynamic");
  }, 60_000);

  it("type-checks the generated entries and route types", async () => {
    const app = await copyFixture("mini-markdown");
    await linkWorkspacePackages(app, ["frontend", "backend", "validation"]);
    await buildApp(app);
    const errors = await generatedTypeErrors(app, [".kamski/entry-*.tsx", ".kamski/types.d.ts"]);
    expect(errors).toBe("");
  }, 120_000);
});
