import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";

const here = import.meta.dirname;
const execFileAsync = promisify(execFile);
const miniMarkdown = join(here, "fixtures", "mini-markdown");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("buildApp markdown fixture", () => {
  it("builds markdown pages, named slots and route types", async () => {
    const app = await copyFixture(miniMarkdown);
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "guide", "index.html"));
    expect(result.written).toContain(join("dist", "plain", "index.html"));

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
    const app = await copyFixture(miniMarkdown);
    await writeFile(
      join(app, "routes", "guide.tsx"),
      "export default function Guide() { return null; }\n",
    );
    await expect(buildApp(app)).rejects.toThrow("duplicate route pattern /guide");
  }, 60_000);

  it("rejects dynamic markdown routes", async () => {
    const app = await copyFixture(miniMarkdown);
    await writeFile(join(app, "routes", "[id].md"), "# hi\n");
    await expect(buildApp(app)).rejects.toThrow("markdown routes cannot be dynamic");
  }, 60_000);

  it("type-checks the generated entries and route types", async () => {
    const tscBin = join(here, "..", "node_modules", "typescript", "bin", "tsc");
    const app = await copyFixture(miniMarkdown);
    const scope = join(app, "node_modules", "@kamski-js");
    await mkdir(scope, { recursive: true });
    await symlink(join(here, "..", "..", "frontend"), join(scope, "frontend"), "dir");
    await symlink(join(here, "..", "..", "backend"), join(scope, "backend"), "dir");
    await buildApp(app);
    const checkConfig = {
      compilerOptions: { noEmit: true, types: [] },
      extends: join(here, "..", "..", "..", "tsconfig.base.json"),
      include: [".kamski/entry-*.tsx", ".kamski/types.d.ts"],
    };
    const configPath = join(app, "tsconfig.kamski-check.json");
    await writeFile(configPath, JSON.stringify(checkConfig));
    const output = await execFileAsync(process.execPath, [tscBin, "-p", configPath]).then(
      () => "",
      (error: unknown) => {
        const e = error as { stdout?: string; stderr?: string };
        return (e.stdout ?? "") + (e.stderr ?? "");
      },
    );
    const appPrefix = `${relative(join(here, ".."), app)}/`;
    const blocks = output.split(/^(?=\S.*\(\d+,\d+\): error TS)/mu);
    const errors = blocks.filter((block) => block.startsWith(appPrefix)).join("");
    expect(errors).toBe("");
  }, 120_000);
});
