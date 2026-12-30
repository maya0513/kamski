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

interface SnippetCandidate {
  col: number | null;
  line: number;
}

type SnippetLocation =
  | { candidates: number[]; kind: "ambiguous" }
  | { kind: "located"; line: number }
  | { kind: "missing" };

function snippetCandidates(lines: readonly string[], snippet: string): SnippetCandidate[] {
  const exact = snippet.replace(/…$/u, "");
  const raw: SnippetCandidate[] = [];
  if (exact !== "") {
    for (const [index, text] of lines.entries()) {
      let at = text.indexOf(exact);
      while (at !== -1) {
        raw.push({ col: at + 1, line: index + 1 });
        at = text.indexOf(exact, at + 1);
      }
    }
  }
  if (raw.length > 0) {
    return raw;
  }
  const wanted = normalize(exact);
  if (wanted === "") {
    return [];
  }
  const found: SnippetCandidate[] = [];
  let joined = "";
  const lineStarts: number[] = [];
  for (const text of lines) {
    lineStarts.push(joined.length);
    joined += `${normalize(text)} `;
  }
  let at = joined.indexOf(wanted);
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
    found.push({ col: null, line: low + 1 });
    at = joined.indexOf(wanted, at + 1);
  }
  return found;
}

// Snippets are often generic (`false`, `""`, a repeated condition), so the
// nearest match is not evidence: it silently rewrites the record to a
// different occurrence when the code moves. Only a unique match, or a match
// singled out by the recorded column, may move a record; anything else is
// reported for a human to resolve instead of being written.
function locateSnippet(
  lines: readonly string[],
  recordedLine: number,
  recordedCol: number,
  snippet: string,
): SnippetLocation {
  if (normalize(snippet.replace(/…$/u, "")) === "") {
    return { kind: "located", line: recordedLine };
  }
  const candidates = snippetCandidates(lines, snippet);
  if (candidates.length === 0) {
    return { kind: "missing" };
  }
  if (candidates.some((candidate) => candidate.line === recordedLine)) {
    return { kind: "located", line: recordedLine };
  }
  const candidateLines = [...new Set(candidates.map((candidate) => candidate.line))];
  const nearest = Math.min(...candidateLines.map((line) => Math.abs(line - recordedLine)));
  if (nearest <= 2) {
    return { kind: "located", line: recordedLine };
  }
  const sameColumn = [
    ...new Set(
      candidates
        .filter((candidate) => candidate.col === recordedCol)
        .map((candidate) => candidate.line),
    ),
  ];
  if (candidateLines.length === 1) {
    return { kind: "located", line: candidateLines[0] as number };
  }
  if (sameColumn.length === 1) {
    return { kind: "located", line: sameColumn[0] as number };
  }
  return { candidates: candidateLines, kind: "ambiguous" };
}

function changedFilesSince(ref: string): Set<string> {
  const output = execFileSync("git", ["diff", "--name-only", ref, "--", "packages"], {
    cwd: root,
    encoding: "utf8",
  });
  return new Set(output.split("\n").filter((line) => line !== ""));
}

function checkRecord(problems: string[]): void {
  const recordPath = join(root, "mutator.record.json");
  if (!existsSync(recordPath)) {
    problems.push(
      "mutator.record.json is missing: run mutation testing through scripts/run-mutator.ts",
    );
    return;
  }
  const record = JSON.parse(readFileSync(recordPath, "utf8")) as {
    packages?: Record<string, Record<string, unknown>>;
  };
  if (typeof record.packages !== "object" || record.packages === null) {
    problems.push("mutator.record.json: packages must be an object");
    return;
  }
  for (const [name, entry] of Object.entries(record.packages)) {
    const label = `mutator.record.json ${name}`;
    const acceptedPath = join(packagesDir, name, "mutator.accepted.json");
    if (!existsSync(acceptedPath)) {
      problems.push(`${label}: packages/${name} has no mutator.accepted.json`);
      continue;
    }
    const acceptedCount = Object.keys(
      JSON.parse(readFileSync(acceptedPath, "utf8")) as Record<string, unknown>,
    ).length;
    if (entry.acceptedRecords !== acceptedCount) {
      problems.push(
        `${label}: acceptedRecords is ${String(entry.acceptedRecords)} but mutator.accepted.json holds ${acceptedCount}: re-run through scripts/run-mutator.ts to record the current state`,
      );
    }
    const counts = entry.counts as Record<string, unknown> | undefined;
    if (typeof counts !== "object" || counts === null) {
      problems.push(`${label}: counts must be an object`);
      continue;
    }
    for (const [status, count] of Object.entries(counts)) {
      if (!Number.isInteger(count) || (count as number) < 0) {
        problems.push(`${label}: counts.${status} must be a non-negative integer`);
      }
    }
    const killed = Number(counts.Killed ?? 0);
    const survived = Number(counts.Survived ?? 0);
    const timeout = Number(counts.Timeout ?? 0);
    const acceptedInReport = Number(entry.acceptedInReport ?? 0);
    const expectedRaw =
      killed + survived + acceptedInReport === 0
        ? null
        : killed / (killed + survived + acceptedInReport);
    const expectedScore =
      killed + survived + timeout === 0 ? null : (killed + timeout) / (killed + survived + timeout);
    const close = (actual: unknown, expected: number | null): boolean =>
      expected === null
        ? actual === null
        : typeof actual === "number" && Math.abs(actual - expected) < 1e-12;
    if (!close(entry.rawKillRate, expectedRaw)) {
      problems.push(
        `${label}: rawKillRate does not match Killed/(Killed+Survived+acceptedInReport) from counts`,
      );
    }
    if (!close(entry.score, expectedScore)) {
      problems.push(
        `${label}: score does not match (Killed+Timeout)/(Killed+Survived+Timeout) from counts`,
      );
    }
    if (
      typeof entry.recordedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(entry.recordedAt) ||
      entry.recordedAt > new Date().toISOString().slice(0, 10)
    ) {
      problems.push(`${label}: recordedAt is not a past ISO date`);
    }
  }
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
  checkRecord(problems);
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
      const located = locateSnippet(lines, line, Number(parsed.groups.col), snippet);
      if (located.kind === "missing") {
        if (pruneMissing) {
          delete records[id];
          pruned += 1;
          console.log(`pruned ${label}: snippet no longer exists in ${file}: ${snippet}`);
        } else {
          problems.push(`${label}: snippet not found in ${file}: ${snippet}`);
        }
      } else if (located.kind === "ambiguous") {
        problems.push(
          `${label}: snippet matches several lines in ${file} (${located.candidates.join(", ")}); ` +
            `none is singled out by the recorded column, so --fix-lines will not guess: ` +
            `point the record at the right line by hand and re-review the reason`,
        );
      } else if (Math.abs(located.line - line) > 2) {
        if (fixLines) {
          record.where = record.where.replace(`${file}:${line}:`, `${file}:${located.line}:`);
          moved += 1;
        } else {
          problems.push(
            `${label}: snippet moved from ${file}:${line} to line ${located.line}; run with --fix-lines and re-review the reason`,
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
