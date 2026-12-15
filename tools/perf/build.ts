import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { measurementHeader, median, rootDir, round } from "./shared.ts";

const APPS = ["halls", "shop", "articles"] as const;
const MEASURED_ROUNDS = 3;

function buildOnce(app: string): number {
  const entry = join(rootDir, "packages", "cli", "dist", "cli", "cli-entry.js");
  const started = performance.now();
  const result = spawnSync(process.execPath, [entry, "build"], {
    cwd: join(rootDir, "dogfooding", app),
    stdio: "pipe",
    encoding: "utf8",
  });
  const elapsed = performance.now() - started;
  if (result.status !== 0) {
    throw new Error(`kamski build for ${app} exited with ${result.status}:\n${result.stderr}`);
  }
  return elapsed;
}

console.log(measurementHeader("direct kamski build per dogfooding app"));
console.log(
  "conditions: one warm-up round discarded, then measured rounds rotate the app order; " +
    "the image cache under each app's node_modules/.cache is in its current state",
);
const samples = new Map<string, number[]>(APPS.map((app) => [app, []]));
for (let roundIndex = 0; roundIndex <= MEASURED_ROUNDS; roundIndex += 1) {
  const order = APPS.map((_, i) => APPS[(i + roundIndex) % APPS.length] as string);
  for (const app of order) {
    const elapsed = buildOnce(app);
    if (roundIndex > 0) {
      samples.get(app)?.push(elapsed);
    }
    console.log(
      `${roundIndex === 0 ? "warm-up" : `round ${roundIndex}`} ${app}: ${round(elapsed / 1000, 2)} s`,
    );
  }
}
for (const app of APPS) {
  const values = samples.get(app) as number[];
  console.log(
    `${app} build: median ${round(median(values) / 1000, 2)} s, ` +
      `range ${round(Math.min(...values) / 1000, 2)}-${round(Math.max(...values) / 1000, 2)} s`,
  );
}
