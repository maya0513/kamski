import { execFile } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture, here, until } from "./fixture-helpers.ts";

const execFileAsync = promisify(execFile);

describe("buildApp content collections fixture", () => {
  it("builds collection pages beside a plain markdown page", async () => {
    const app = await copyFixture("mini-content");
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "index.html"));
    expect(result.written).toContain(join("dist", "posts", "hello", "index.html"));
    expect(result.written).toContain(join("dist", "posts", "second", "index.html"));
    expect(result.written).toContain(join("dist", "about", "index.html"));

    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("mini-content home");
    expect(home.indexOf("Second post")).toBeLessThan(home.indexOf("Hello post"));

    const hello = await readFile(join(app, "dist", "posts", "hello", "index.html"), "utf8");
    expect(hello).toContain("<title>Hello post — mini-content</title>");
    expect(hello).toContain('<meta name="description" content="By Maya">');
    expect(hello).toContain("by Maya (editor)");
    expect(hello).toContain("<h1>Hello post</h1>");

    const second = await readFile(join(app, "dist", "posts", "second", "index.html"), "utf8");
    expect(second).toContain("by Ren (writer)");

    const about = await readFile(join(app, "dist", "about", "index.html"), "utf8");
    expect(about).toContain("A plain markdown page beside the collections.");

    const generated = await readFile(join(app, ".kamski", "content.ts"), "utf8");
    expect(generated).toContain("createContentAccess<typeof collections>");
    expect(generated).toContain('"collection":"authors"');
  }, 60_000);

  it("fails the build with file and field when frontmatter breaks the schema", async () => {
    const app = await copyFixture("mini-content");
    await writeFile(
      join(app, "content", "posts", "broken.md"),
      '---\ntitle: Broken\ndate: "2026-12-06"\nauthor: ghost\n---\n# Broken\n',
    );
    await expect(buildApp(app)).rejects.toThrow(
      'content/posts/broken.md: author references collection "authors" id "ghost"',
    );
  }, 60_000);

  it("type-checks the generated content module and its consumers", async () => {
    const tscBin = join(here, "..", "node_modules", "typescript", "bin", "tsc");
    const app = await copyFixture("mini-content");
    const scope = join(app, "node_modules", "@kamski-js");
    await mkdir(scope, { recursive: true });
    await symlink(join(here, "..", "..", "frontend"), join(scope, "frontend"), "dir");
    await symlink(join(here, "..", "..", "backend"), join(scope, "backend"), "dir");
    await buildApp(app);
    const checkConfig = {
      compilerOptions: { noEmit: true, types: [] },
      extends: join(here, "..", "..", "..", "tsconfig.base.json"),
      include: [
        ".kamski/entry-*.tsx",
        ".kamski/content.ts",
        ".kamski/types.d.ts",
        "kamski.content.ts",
        "routes/**/*.tsx",
      ],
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

  it("reloads collection files and the declaration in dev", async () => {
    const app = await copyFixture("mini-content");
    const server = await startDevServer(app, { port: 0 });
    expect(server.shuttingDown).toBe(false);
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const first = await fetch(`${base}/posts/hello`);
      expect(await first.text()).toContain("Hello post");

      const postFile = join(app, "content", "posts", "hello.md");
      const original = await readFile(postFile, "utf8");
      await writeFile(postFile, original.replace("Hello post", "Edited post"));
      const edited = await until(async () => {
        const res = await fetch(`${base}/posts/hello`);
        return (await res.text()).includes("Edited post");
      }, 30_000);
      expect(edited).toBe(true);

      const authorFile = join(app, "content", "authors", "maya.yaml");
      await writeFile(authorFile, "name: Maya\nrole: publisher\n");
      const roleEdited = await until(async () => {
        const res = await fetch(`${base}/posts/hello`);
        return (await res.text()).includes("by Maya (publisher)");
      }, 30_000);
      expect(roleEdited).toBe(true);

      await writeFile(
        join(app, "content", "posts", "third.md"),
        '---\ntitle: Third post\ndate: "2026-12-09"\nauthor: maya\n---\n# Third post\n',
      );
      const added = await until(async () => {
        const res = await fetch(`${base}/posts/third`);
        return res.status === 200 && (await res.text()).includes("Third post");
      }, 30_000);
      expect(added).toBe(true);
    } finally {
      await server.close();
    }
  }, 120_000);
});
