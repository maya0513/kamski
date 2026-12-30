import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { startDevServer } from "./dev/dev.ts";
import {
  copyFixture,
  generatedTypeErrors,
  linkWorkspacePackages,
  until,
} from "./fixture.test-helpers.ts";

describe("buildApp content collections fixture", () => {
  it("builds collection pages beside a plain markdown page", async () => {
    const app = await copyFixture("mini-content");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/index.html");
    expect(result.written).toContain("dist/posts/hello/index.html");
    expect(result.written).toContain("dist/posts/second/index.html");
    expect(result.written).toContain("dist/about/index.html");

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
    expect(generated).toContain('"buildOnly":["authors","posts"]');

    const runtime = await readFile(join(app, ".kamski", "internal", "content-runtime.ts"), "utf8");
    expect(runtime).not.toContain("Hello post");
    const serverBundle = await readFile(
      join(app, ".kamski", "internal", "server", "entry-server.js"),
      "utf8",
    );
    expect(serverBundle).not.toContain("Hello post");
    expect(serverBundle).not.toContain("Second post");
    expect(serverBundle).toContain('declares runtime: "build"');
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
    const app = await copyFixture("mini-content");
    await linkWorkspacePackages(app, ["frontend", "backend", "validation"]);
    await buildApp(app);
    const errors = await generatedTypeErrors(app, [
      ".kamski/entry-*.tsx",
      ".kamski/content.ts",
      ".kamski/types.d.ts",
      "kamski.content.ts",
      "routes/**/*.tsx",
    ]);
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

describe("dev build-only collections", () => {
  it("serves static pages from build content and rejects request-time reads in dev", async () => {
    const app = await copyFixture("mini-content");
    await writeFile(join(app, "routes", "live.css"), "main { color: red; }\n");
    await writeFile(
      join(app, "routes", "live.tsx"),
      [
        'import { definePage, type PageProps } from "@kamski-js/frontend";',
        'import { getCollection } from "#kamski/content";',
        'import "./live.css";',
        "",
        "export const page = definePage({",
        '  render: "server",',
        "  load() {",
        '    return { count: getCollection("posts").length };',
        "  },",
        "});",
        "",
        "export default function Live(props: PageProps<typeof page>) {",
        "  return <main>{props.count} posts</main>;",
        "}",
        "",
      ].join("\n"),
    );
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const staticPage = await fetch(`${base}/posts/hello`);
      expect(staticPage.status).toBe(200);
      expect(await staticPage.text()).toContain("Hello post");
      const live = await fetch(`${base}/live`);
      expect(live.status).toBe(500);
      expect(await live.text()).toContain('collection "posts" declares runtime: "build"');
    } finally {
      await server.close();
    }
  }, 120_000);
});
