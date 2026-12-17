import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { here } from "./fixture.test-helpers.ts";

async function sweepTmpDirs(): Promise<void> {
  const entries = await readdir(here);
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith(".tmp-"))
      .map(async (entry) => {
        await rm(join(here, entry), { force: true, recursive: true });
      }),
  );
}

export default async function setup(): Promise<() => Promise<void>> {
  await sweepTmpDirs();
  return async () => {
    await sweepTmpDirs();
  };
}
