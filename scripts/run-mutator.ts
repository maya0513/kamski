import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const recordPath = join(root, "mutator.record.json");

interface Mutant {
  status?: unknown;
  statusReason?: unknown;
}

interface MutationReport {
  files?: Record<string, { mutants?: Mutant[] }>;
}

interface PackageRecord {
  acceptedInReport: number;
  acceptedRecords: number;
  commit: string | null;
  counts: Record<string, number>;
  rawKillRate: number | null;
  recordedAt: string;
  score: number | null;
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function recordRun(packageName: string): void {
  const packageDir = join(root, "packages", packageName);
  const reportPath = join(packageDir, ".mutator", "report", "mutation.json");
  if (!existsSync(reportPath)) {
    throw new Error(
      `mutator report not found at packages/${packageName}/.mutator/report/mutation.json: the run produced no json report to record`,
    );
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as MutationReport;
  const counts: Record<string, number> = {};
  let acceptedInReport = 0;
  for (const file of Object.values(report.files ?? {})) {
    for (const mutant of file.mutants ?? []) {
      const status = typeof mutant.status === "string" ? mutant.status : "Unknown";
      counts[status] = (counts[status] ?? 0) + 1;
      if (
        status === "Ignored" &&
        typeof mutant.statusReason === "string" &&
        mutant.statusReason.startsWith("accepted")
      ) {
        acceptedInReport += 1;
      }
    }
  }
  const acceptedPath = join(packageDir, "mutator.accepted.json");
  const acceptedRecords = existsSync(acceptedPath)
    ? Object.keys(JSON.parse(readFileSync(acceptedPath, "utf8")) as Record<string, unknown>).length
    : 0;
  const killed = counts.Killed ?? 0;
  const survived = counts.Survived ?? 0;
  const timeout = counts.Timeout ?? 0;
  const commitResult = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  const entry: PackageRecord = {
    acceptedInReport,
    acceptedRecords,
    commit: commitResult.status === 0 ? commitResult.stdout.trim() : null,
    counts,
    rawKillRate: rate(killed, killed + survived + acceptedInReport),
    recordedAt: new Date().toISOString().slice(0, 10),
    score: rate(killed + timeout, killed + survived + timeout),
  };
  const current = existsSync(recordPath)
    ? (JSON.parse(readFileSync(recordPath, "utf8")) as { packages?: Record<string, PackageRecord> })
    : { packages: {} };
  const packages = { ...current.packages, [packageName]: entry };
  const sorted = Object.fromEntries(
    Object.entries(packages).toSorted(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(recordPath, `${JSON.stringify({ packages: sorted }, null, 2)}\n`);
  console.log(
    `${packageName}: recorded raw kill rate ${entry.rawKillRate === null ? "n/a" : entry.rawKillRate.toFixed(4)}, score ${entry.score === null ? "n/a" : entry.score.toFixed(4)}, accepted records ${acceptedRecords}, pending mutants ${counts.Pending ?? 0} in mutator.record.json`,
  );
}

function main(): number {
  const [packageName, ...rest] = process.argv.slice(2);
  if (packageName === undefined || !/^[a-z][a-z0-9-]*$/u.test(packageName)) {
    console.error("usage: node scripts/run-mutator.ts <package> [-- <mutator args>]");
    return 2;
  }
  const packageDir = join(root, "packages", packageName);
  if (!existsSync(join(packageDir, "mutator.config.ts"))) {
    console.error(`packages/${packageName} has no mutator.config.ts`);
    return 2;
  }
  const mutatorArgs = rest[0] === "--" ? rest.slice(1) : rest;
  if (mutatorArgs.includes("--record-only")) {
    recordRun(packageName);
    return 0;
  }
  const reporters: string[] = [];
  if (!mutatorArgs.includes("--reporter")) {
    reporters.push("--reporter", "text");
  }
  if (!mutatorArgs.includes("json")) {
    reporters.push("--reporter", "json");
  }
  const bin = join(packageDir, "node_modules", ".bin", "mutator");
  const reportPath = join(packageDir, ".mutator", "report", "mutation.json");
  const reportBefore = existsSync(reportPath) ? statSync(reportPath).mtimeMs : null;
  const result = spawnSync(bin, [...mutatorArgs, ...reporters], {
    cwd: packageDir,
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    console.error(`failed to run mutator for ${packageName}: ${result.error.message}`);
    return 1;
  }
  const reportAfter = existsSync(reportPath) ? statSync(reportPath).mtimeMs : null;
  if (reportAfter === null || reportAfter === reportBefore) {
    console.error(
      `mutator for ${packageName} produced no fresh json report: mutator.record.json is unchanged`,
    );
    return result.status === 0 || result.status === null ? 1 : result.status;
  }
  recordRun(packageName);
  return result.status ?? 1;
}

process.exitCode = main();
