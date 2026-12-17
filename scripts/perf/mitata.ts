import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { measurementHeader, rootDir } from "./shared.ts";

const BENCH_PACKAGES = ["validation", "stores", "auth", "backend", "frontend", "cli"] as const;
const WARM_UP_MS = 20_000;

function benchFiles(): { packageName: string; file: string }[] {
  const files: { packageName: string; file: string }[] = [];
  for (const packageName of BENCH_PACKAGES) {
    const benchDir = join(rootDir, "packages", packageName, "bench");
    for (const file of readdirSync(benchDir).toSorted()) {
      if (file.endsWith(".bench.ts")) {
        files.push({ file, packageName });
      }
    }
  }
  return files;
}

function warmUp(): void {
  const deadline = Date.now() + WARM_UP_MS;
  let sink = 0;
  while (Date.now() < deadline) {
    for (let i = 0; i < 1_000_000; i += 1) {
      sink += Math.sqrt(i + (sink % 97));
    }
  }
  if (!Number.isFinite(sink)) {
    throw new Error("warm-up load produced a non-finite sink");
  }
}

const filters = process.argv.slice(2);
const selected = benchFiles().filter(
  (entry) =>
    filters.length === 0 ||
    filters.some((filter) => `${entry.packageName}/${entry.file}`.includes(filter)),
);
if (selected.length === 0) {
  throw new Error(`no bench file matches ${filters.join(", ")}`);
}

console.log(measurementHeader("mitata, each bench file run directly with node"));
console.log(`warm-up load: ${WARM_UP_MS} ms in this process before the first bench file`);
warmUp();
for (const entry of selected) {
  console.log(`\n=== packages/${entry.packageName}/bench/${entry.file} ===`);
  const result = spawnSync(process.execPath, [join("bench", entry.file)], {
    cwd: join(rootDir, "packages", entry.packageName),
    env: { ...process.env, NO_COLOR: "1" },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`bench ${entry.packageName}/${entry.file} exited with ${result.status}`);
  }
}
