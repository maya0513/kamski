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
  it("writes the five minimal project files", async () => {
    const parent = await tempParent();
    const written = await scaffoldProject("my-app", parent);
    expect(written).toEqual([
      "package.json",
      "kamski.config.ts",
      join("routes", "index.tsx"),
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
    expect(pkg.dependencies["@kamski-js/frontend"]).toBe("^0.10.0");
    expect(pkg.dependencies["@kamski-js/backend"]).toBe("^0.10.0");
    const config = await readFile(join(parent, "my-app", "kamski.config.ts"), "utf8");
    expect(config).toContain('defineConfig({ title: "my-app" })');
    const page = await readFile(join(parent, "my-app", "routes", "index.tsx"), "utf8");
    expect(page).toContain("Welcome to kamski");
    const endpoint = await readFile(join(parent, "my-app", "endpoints", "health.ts"), "utf8");
    expect(endpoint).toContain('path: "/api/health"');
    const server = await readFile(join(parent, "my-app", "kamski.server.ts"), "utf8");
    expect(server).toContain("export function createCtx()");
  });

  it("accepts an existing empty directory", async () => {
    const parent = await tempParent();
    await mkdir(join(parent, "empty-app"));
    await expect(scaffoldProject("empty-app", parent)).resolves.toHaveLength(5);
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
