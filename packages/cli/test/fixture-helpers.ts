import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { buildApp } from "../src/build/build.ts";

export const here = import.meta.dirname;

export async function copyFixture(name: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", name), app, { recursive: true });
  return app;
}

export async function builtFixture(name: string): Promise<string> {
  const app = await copyFixture(name);
  await buildApp(app);
  return app;
}

export async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  return untilBy(check, Date.now() + timeoutMs);
}

async function untilBy(
  check: () => boolean | Promise<boolean>,
  deadline: number,
): Promise<boolean> {
  if (await check()) {
    return true;
  }
  if (Date.now() >= deadline) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 25);
  });
  return untilBy(check, deadline);
}

const execFileAsync = promisify(execFile);

export async function appWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-content-"));
  await Promise.all(
    Object.entries(files).map(async ([path, source]) => {
      const target = join(root, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, source);
    }),
  );
  return root;
}

export async function linkWorkspacePackages(app: string, names: readonly string[]): Promise<void> {
  const scope = join(app, "node_modules", "@kamski-js");
  await mkdir(scope, { recursive: true });
  await Promise.all(
    names.map(async (name) => symlink(join(here, "..", "..", name), join(scope, name), "dir")),
  );
}

export async function generatedTypeErrors(
  app: string,
  include: readonly string[],
  compilerOptions?: Record<string, unknown>,
): Promise<string> {
  const checkConfig = {
    compilerOptions: compilerOptions ?? { noEmit: true, types: [] },
    extends: join(here, "..", "..", "..", "tsconfig.base.json"),
    include,
  };
  const configPath = join(app, "tsconfig.kamski-check.json");
  await writeFile(configPath, JSON.stringify(checkConfig));
  const tscBin = join(here, "..", "node_modules", "typescript", "bin", "tsc");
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
