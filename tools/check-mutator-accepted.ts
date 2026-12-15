import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const packagesDir = join(root, "packages");

interface Record_ {
  reason?: unknown;
  where?: unknown;
  reviewed?: unknown;
}

const includeRegexCache = new Map<string, RegExp>();

function includeMatches(patterns: readonly string[], file: string): boolean {
  return patterns.some((pattern) => {
    if (!pattern.includes("*")) {
      return pattern === file;
    }
    let regex = includeRegexCache.get(pattern);
    if (regex === undefined) {
      regex = new RegExp(
        `^${pattern
          .replaceAll(".", String.raw`\.`)
          .replaceAll("**/", "(?:.*/)?")
          .replaceAll("*", "[^/]*")}$`,
        "u",
      );
      includeRegexCache.set(pattern, regex);
    }
    return regex.test(file);
  });
}

function includeList(packageDir: string): string[] {
  const config = readFileSync(join(packageDir, "mutator.config.ts"), "utf8");
  const match = /include:\s*\[(?<body>[\s\S]*?)\]/u.exec(config);
  const files: string[] = [];
  if (match?.groups?.body !== undefined) {
    for (const entry of match.groups.body.matchAll(/"(?<file>src\/[^"]+)"/gu)) {
      if (entry.groups?.file !== undefined) {
        files.push(entry.groups.file);
      }
    }
  }
  return files;
}

function normalize(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

function locateSnippet(
  lines: readonly string[],
  recordedLine: number,
  snippet: string,
): number | null {
  const wanted = normalize(snippet.replace(/…$/u, ""));
  if (wanted === "") {
    return recordedLine;
  }
  const probe = wanted.length > 40 ? wanted.slice(0, 40) : wanted;
  const found: number[] = [];
  let joined = "";
  const lineStarts: number[] = [];
  for (const text of lines) {
    lineStarts.push(joined.length);
    joined += `${normalize(text)} `;
  }
  let at = joined.indexOf(probe);
  while (at !== -1) {
    let low = 0;
    let high = lineStarts.length;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if ((lineStarts[mid] as number) <= at) {
        low = mid;
      } else {
        high = mid;
      }
    }
    found.push(low + 1);
    at = joined.indexOf(probe, at + 1);
  }
  if (found.length === 0) {
    return null;
  }
  return (
    found.toSorted((a, b) => Math.abs(a - recordedLine) - Math.abs(b - recordedLine))[0] ?? null
  );
}

function changedFilesSince(ref: string): Set<string> {
  const output = execFileSync("git", ["diff", "--name-only", ref, "--", "packages"], {
    cwd: root,
    encoding: "utf8",
  });
  return new Set(output.split("\n").filter((line) => line !== ""));
}

function main(): number {
  const args = process.argv.slice(2);
  const sinceIndex = args.indexOf("--since");
  const since = sinceIndex === -1 ? undefined : args[sinceIndex + 1];
  if (sinceIndex !== -1 && since === undefined) {
    console.error("usage: check-mutator-accepted [--since <git-ref>] [--fix-lines]");
    return 2;
  }
  const fixLines = args.includes("--fix-lines");
  const pruneMissing = args.includes("--prune-missing");
  let pruned = 0;
  let moved = 0;
  const changed = since === undefined ? new Set<string>() : changedFilesSince(since);
  const problems: string[] = [];
  const reviewQueue: string[] = [];
  let total = 0;
  for (const name of readdirSync(packagesDir).sort()) {
    const packageDir = join(packagesDir, name);
    const acceptedPath = join(packageDir, "mutator.accepted.json");
    if (!existsSync(acceptedPath)) {
      continue;
    }
    const records = JSON.parse(readFileSync(acceptedPath, "utf8")) as Record<string, Record_>;
    const included = includeList(packageDir);
    const sourceLinesCache = new Map<string, string[]>();
    const seenWhere = new Set<string>();
    let count = 0;
    for (const [id, record] of Object.entries(records)) {
      count += 1;
      const label = `${name} ${id}`;
      for (const key of Object.keys(record)) {
        if (!["reason", "where", "reviewed"].includes(key)) {
          problems.push(`${label}: unknown key "${key}"`);
        }
      }
      if (typeof record.reason !== "string" || record.reason.trim() === "") {
        problems.push(`${label}: reason is missing`);
      }
      if (
        record.reviewed !== undefined &&
        (typeof record.reviewed !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/u.test(record.reviewed) ||
          record.reviewed > new Date().toISOString().slice(0, 10))
      ) {
        problems.push(`${label}: reviewed is not a past ISO date`);
      }
      if (typeof record.where !== "string") {
        problems.push(`${label}: where is missing`);
        continue;
      }
      if (seenWhere.has(record.where)) {
        problems.push(`${label}: duplicate where ${record.where}`);
      }
      seenWhere.add(record.where);
      const parsed = /^(?<file>src\/[^:]+):(?<line>\d+):(?<col>\d+) (?<snippet>.*?) -> /u.exec(
        record.where,
      );
      if (parsed?.groups === undefined) {
        problems.push(`${label}: where does not parse: ${record.where}`);
        continue;
      }
      const { file, snippet } = parsed.groups;
      const line = Number(parsed.groups.line);
      if (file === undefined || snippet === undefined) {
        problems.push(`${label}: where does not parse: ${record.where}`);
        continue;
      }
      if (!includeMatches(included, file)) {
        if (pruneMissing) {
          delete records[id];
          pruned += 1;
          console.log(`pruned ${label}: ${file} is not in the mutator include list`);
          continue;
        }
        problems.push(`${label}: ${file} is not in the mutator include list`);
      }
      const sourcePath = join(packageDir, file);
      if (!existsSync(sourcePath)) {
        problems.push(`${label}: ${file} does not exist`);
        continue;
      }
      let lines = sourceLinesCache.get(file);
      if (lines === undefined) {
        lines = readFileSync(sourcePath, "utf8").split("\n");
        sourceLinesCache.set(file, lines);
      }
      const located = locateSnippet(lines, line, snippet);
      if (located === null) {
        if (pruneMissing) {
          delete records[id];
          pruned += 1;
          console.log(`pruned ${label}: snippet no longer exists in ${file}: ${snippet}`);
        } else {
          problems.push(`${label}: snippet not found in ${file}: ${snippet}`);
        }
      } else if (Math.abs(located - line) > 2) {
        if (fixLines) {
          record.where = record.where.replace(`${file}:${line}:`, `${file}:${located}:`);
          moved += 1;
        } else {
          problems.push(
            `${label}: snippet moved from ${file}:${line} to line ${located}; run with --fix-lines and re-review the reason`,
          );
        }
      }
      if (changed.has(`packages/${name}/${file}`)) {
        reviewQueue.push(`${label}: ${record.where}`);
      }
    }
    if (fixLines || pruneMissing) {
      writeFileSync(acceptedPath, `${JSON.stringify(records, null, 2)}\n`);
    }
    total += count;
    console.log(`${name}: ${count} accepted records`);
  }
  console.log(`total: ${total} accepted records`);
  if (fixLines) {
    console.log(`updated line numbers: ${moved}`);
  }
  if (pruneMissing) {
    console.log(`pruned records: ${pruned}`);
  }
  if (since !== undefined) {
    console.log(`records in files changed since ${since}: ${reviewQueue.length}`);
    for (const entry of reviewQueue) {
      console.log(`  re-review ${entry}`);
    }
  }
  if (problems.length > 0) {
    console.error(`problems: ${problems.length}`);
    for (const problem of problems) {
      console.error(`  ${problem}`);
    }
    return 1;
  }
  console.log("all accepted records point at current code");
  return 0;
}

process.exitCode = main();
