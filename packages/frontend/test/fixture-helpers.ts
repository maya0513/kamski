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
