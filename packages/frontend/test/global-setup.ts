import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

const testDir = import.meta.dirname;

async function sweepTmpDirs(): Promise<void> {
  const entries = await readdir(testDir);
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith(".tmp-"))
      .map(async (entry) => {
        await rm(join(testDir, entry), { force: true, recursive: true });
      }),
  );
}

export default async function setup(): Promise<() => Promise<void>> {
  await sweepTmpDirs();
  return async () => {
    await sweepTmpDirs();
  };
}
