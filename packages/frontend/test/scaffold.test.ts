import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { scaffoldProject } from "../src/cli/scaffold.ts";

async function tempParent(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-scaffold-"));
  return dir;
}

describe("scaffoldProject", () => {
  it("writes the six minimal project files", async () => {
    const parent = await tempParent();
    const written = await scaffoldProject("my-app", parent);
    expect(written).toEqual([
      "package.json",
      "kamski.config.ts",
      join("routes", "index.tsx"),
      join("routes", "now.tsx"),
      join("endpoints", "health.ts"),
      "kamski.server.ts",
    ]);
    const pkg = JSON.parse(await readFile(join(parent, "my-app", "package.json"), "utf8")) as {
      name: string;
      private: boolean;
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("my-app");
    expect(pkg.private).toBe(true);
    expect(pkg.scripts).toEqual({
      build: "kamski build",
      dev: "kamski dev",
      start: "kamski start",
    });
    expect(pkg.dependencies["@kamski-js/frontend"]).toBe("^0.10.1");
    expect(pkg.dependencies["@kamski-js/backend"]).toBe("^0.10.1");
    const config = await readFile(join(parent, "my-app", "kamski.config.ts"), "utf8");
    expect(config).toContain('defineConfig({ title: "my-app" })');
    const page = await readFile(join(parent, "my-app", "routes", "index.tsx"), "utf8");
    expect(page).toContain("Welcome to kamski");
    const now = await readFile(join(parent, "my-app", "routes", "now.tsx"), "utf8");
    expect(now).toContain('export const mode = "ssr";');
    const endpoint = await readFile(join(parent, "my-app", "endpoints", "health.ts"), "utf8");
    expect(endpoint).toContain('path: "/api/health"');
    const server = await readFile(join(parent, "my-app", "kamski.server.ts"), "utf8");
    expect(server).toContain("export function createCtx()");
  });

  it("writes the exact template contents", async () => {
    const parent = await tempParent();
    await scaffoldProject("my-app", parent);
    const root = join(parent, "my-app");
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    expect(pkg).toEqual({
      dependencies: {
        "@kamski-js/backend": "^0.10.1",
        "@kamski-js/frontend": "^0.10.1",
        "@preact/signals": "^2.11.4",
        preact: "^11.2.0",
      },
      name: "my-app",
      private: true,
      scripts: { build: "kamski build", dev: "kamski dev", start: "kamski start" },
      type: "module",
      version: "0.1.0",
    });
    await expect(readFile(join(root, "kamski.config.ts"), "utf8")).resolves.toBe(
      'import { defineConfig } from "@kamski-js/frontend";\n\nexport default defineConfig({ title: "my-app" });\n',
    );
    await expect(readFile(join(root, "routes", "index.tsx"), "utf8")).resolves.toBe(
      'export default function Home() {\n  return (\n    <main>\n      <h1>Welcome to kamski</h1>\n      <p>Edit routes/index.tsx to start building.</p>\n      <p>Open <a href="/now">/now</a> for a page rendered on the server.</p>\n    </main>\n  );\n}\n',
    );
    await expect(readFile(join(root, "routes", "now.tsx"), "utf8")).resolves.toBe(
      'export const mode = "ssr";\n\nexport function load() {\n  return { now: new Date().toISOString() };\n}\n\nexport default function Now(props: { data: { now: string } }) {\n  return (\n    <main>\n      <h1>Now</h1>\n      <p>Rendered on the server at {props.data.now}</p>\n    </main>\n  );\n}\n',
    );
    await expect(readFile(join(root, "endpoints", "health.ts"), "utf8")).resolves.toBe(
      'import { endpoint, v } from "@kamski-js/backend";\n\nexport default endpoint(\n  {\n    auth: "public",\n    method: "GET",\n    output: v.object({ status: v.literal("ok") }),\n    path: "/api/health",\n  },\n  () => ({ status: "ok" as const }),\n);\n',
    );
    await expect(readFile(join(root, "kamski.server.ts"), "utf8")).resolves.toBe(
      "/**\n * サーバ設定ファイル。createCtx が用意したオブジェクトが、\n * エンドポイントとページの load に同じものとして渡る。\n */\nexport function createCtx(): Record<string, unknown> {\n  return {};\n}\n",
    );
  });

  it("accepts an existing empty directory", async () => {
    const parent = await tempParent();
    await mkdir(join(parent, "empty-app"));
    await expect(scaffoldProject("empty-app", parent)).resolves.toHaveLength(6);
  });

  it("refuses a non-empty existing directory", async () => {
    const parent = await tempParent();
    await mkdir(join(parent, "taken"));
    await writeFile(join(parent, "taken", "keep.txt"), "x");
    await expect(scaffoldProject("taken", parent)).rejects.toThrow(
      "directory already exists and is not empty",
    );
  });

  it("rejects names that could escape the parent directory", async () => {
    const parent = await tempParent();
    const names = ["", ".", "..", "../evil", "a/b", String.raw`a\b`, "-leading", "white space"];
    await Promise.all(
      names.map(async (name) => {
        await expect(scaffoldProject(name, parent)).rejects.toThrow("invalid project name");
      }),
    );
  });
});
