import { cp, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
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
  if (await check()) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 250);
  });
  return until(check, timeoutMs - 250);
}
