import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { loadBuiltApp } from "@kamski-js/frontend/internal";
import { findNodeSpecifiers } from "../src/build/workers-variants.ts";
import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture, here } from "./fixture-helpers.ts";

const execFileAsync = promisify(execFile);

describe("workers variants in buildApp", () => {
  it("swaps variants into the workers bundle only and reports unused ones", async () => {
    const app = await copyFixture("mini-workers");
    const result = await buildApp(app);
    expect(result.notes).toEqual([
      'workers variant "lib/unused.workers.ts" is not used: its base module "lib/unused.ts" is not part of the server module graph',
    ]);
    const serverDir = join(app, ".kamski", "internal", "server");
    const mainBundle = await readFile(join(serverDir, "entry-server.js"), "utf8");
    expect(mainBundle).toContain('from "node:os"');
    expect(mainBundle).not.toContain("workers-memory");
    const workersBundle = await readFile(join(serverDir, "entry-server.workers.js"), "utf8");
    expect(workersBundle).toContain("workers-memory");
    expect(findNodeSpecifiers(workersBundle)).toEqual([]);
    const mainTypes = await readFile(join(serverDir, "entry-server.d.ts"), "utf8");
    const workersTypes = await readFile(join(serverDir, "entry-server.workers.d.ts"), "utf8");
    expect(workersTypes).toBe(mainTypes);
    const worker = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(worker).toContain('import * as entry from "../server/entry-server.workers.js";');
    const checksDir = join(app, ".kamski", "internal", "variant-checks");
    expect((await readdir(checksDir)).toSorted()).toEqual(["lib-kernel.ts", "lib-unused.ts"]);
    const kernelCheck = await readFile(join(checksDir, "lib-kernel.ts"), "utf8");
    expect(kernelCheck).toContain(
      `import * as baseModule from ${JSON.stringify(join(app, "lib", "kernel.ts").split("\\").join("/"))};`,
    );
    expect(kernelCheck).toContain("const baseMatchesWorkers: typeof workersModule = baseModule;");
    const loaded = await loadBuiltApp(app);
    const ctx = (await loaded.entry.getCtx?.()) as { marker: string };
    expect(ctx.marker.startsWith("node-os:")).toBe(true);
  }, 120_000);

  it("leaves an app without variants byte-identical in shape", async () => {
    const app = await copyFixture("mini-plain");
    const result = await buildApp(app);
    expect(result.notes.some((note) => note.includes("workers variant"))).toBe(false);
    const serverDir = join(app, ".kamski", "internal", "server");
    expect((await readdir(serverDir)).toSorted()).toEqual(["entry-server.d.ts", "entry-server.js"]);
    expect(existsSync(join(app, ".kamski", "internal", "variant-checks"))).toBe(false);
    const worker = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(worker).toContain('import * as entry from "../server/entry-server.js";');
  }, 60_000);

  it("rejects an orphan variant with the rule named", async () => {
    const app = await copyFixture("mini-workers-orphan");
    await expect(buildApp(app)).rejects.toThrow(
      'workers variant "lib/lonely.workers.ts" has no base module',
    );
  }, 60_000);

  it("rejects a variant inside a convention directory", async () => {
    const app = await copyFixture("mini-workers");
    await writeFile(
      join(app, "routes", "index.workers.tsx"),
      "export default function Home() {\n  return <p>variant</p>;\n}\n",
    );
    await expect(buildApp(app)).rejects.toThrow(
      'workers variant "routes/index.workers.tsx" is inside the routes directory ("routes")',
    );
  }, 60_000);

  it("rejects a server-only module inside a convention directory", async () => {
    await Promise.all(
      ["routes", "islands", "endpoints", "feeds"].map(async (dir) => {
        const app = await copyFixture("mini-workers");
        await mkdir(join(app, dir), { recursive: true });
        await writeFile(join(app, dir, "helper.server.ts"), "export const helper = 1;\n");
        await expect(buildApp(app)).rejects.toThrow(
          `server-only module "${dir}/helper.server.ts" is inside the ${dir} directory ("${dir}")`,
        );
      }),
    );
  }, 60_000);

  it("rejects when the workers bundle still imports node builtins", async () => {
    const app = await copyFixture("mini-workers");
    await writeFile(
      join(app, "lib", "kernel.workers.ts"),
      'import { readFileSync } from "node:fs";\n\nexport const marker = "workers-fs:" + String(readFileSync("/dev/null", "utf8").length);\n',
    );
    await expect(buildApp(app)).rejects.toThrow(
      "the Cloudflare Workers bundle imports Node.js builtins (node:fs)",
    );
  }, 60_000);
});

async function checkVariantApp(mutate: ((app: string) => Promise<void>) | null): Promise<string> {
  const tscBin = join(here, "..", "node_modules", "typescript", "bin", "tsc");
  const app = await copyFixture("mini-workers");
  const scope = join(app, "node_modules", "@kamski-js");
  await mkdir(scope, { recursive: true });
  await symlink(join(here, "..", "..", "frontend"), join(scope, "frontend"), "dir");
  await symlink(join(here, "..", "..", "backend"), join(scope, "backend"), "dir");
  if (mutate !== null) {
    await mutate(app);
  }
  await buildApp(app);
  const checkConfig = {
    compilerOptions: {
      noEmit: true,
      typeRoots: [join(here, "..", "..", "backend", "node_modules", "@types")],
      types: ["node"],
    },
    extends: join(here, "..", "..", "..", "tsconfig.base.json"),
    include: [".kamski/internal/entry-*.tsx", ".kamski/internal/variant-checks/*.ts"],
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
  const appPrefix = `${relative(join(here, ".."), app).split("\\").join("/")}/`;
  const blocks = output.split(/^(?=\S.*\(\d+,\d+\): error TS)/mu);
  return blocks.filter((block) => block.startsWith(appPrefix)).join("");
}

describe("variant check files under the app typecheck", () => {
  it("pass when base and variant export shapes match", async () => {
    expect(await checkVariantApp(null)).toBe("");
  }, 120_000);

  it("fail the app typecheck when the variant export shape drifts", async () => {
    const output = await checkVariantApp(async (app) => {
      await writeFile(join(app, "lib", "kernel.workers.ts"), "export const marker: number = 42;\n");
    });
    expect(output).toContain("variant-checks");
    expect(output).toContain("lib-kernel.ts");
  }, 120_000);
});

describe("workers variants in dev", () => {
  it("serves the default graph, notes that variants are unused and writes check files", async () => {
    const app = await copyFixture("mini-workers");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const dev = await startDevServer(app, { port: 0 });
    try {
      const messages = log.mock.calls.map((call) => String(call[0]));
      expect(
        messages.some((message) =>
          message.includes("workers variant(s) found; dev always uses the default module graph"),
        ),
      ).toBe(true);
      const home = await (await fetch(`http://127.0.0.1:${dev.port}/`)).text();
      expect(home).toContain("mini workers home");
      expect(
        existsSync(join(app, ".kamski", "internal", "server", "entry-server.workers.js")),
      ).toBe(false);
      expect(existsSync(join(app, ".kamski", "internal", "variant-checks", "lib-kernel.ts"))).toBe(
        true,
      );
    } finally {
      await dev.close();
      log.mockRestore();
    }
  }, 60_000);
});
