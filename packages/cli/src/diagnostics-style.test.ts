import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { here } from "./fixture.test-helpers.ts";

const MESSAGE =
  /(?:new (?<kind>Error|TypeError|RangeError)\(|create(?:Serialize|Api|DeclaredApi|Validation|SseEventValidation)Error\(|(?:yamlError|frontmatterError)\(\s*[\w.]+,\s*[\w.]+,|parserError\(\s*state,|\bfail\(|\bmessage:)\s*(?<quote>["'`])(?<message>(?:(?!\k<quote>)[\s\S]){0,500}?)\k<quote>/gu;
const PROBLEM_DETAIL =
  /(?:return|details\.push\()\s*(?<quote>["'`])(?<message>(?:(?!\k<quote>)[\s\S]){0,500}?)\k<quote>/gu;
const CAPITALIZED_SUBJECTS = /^(?:CBOR|ES256|RS256|APP_SECRET|AsyncBoundary|ImageData|__Host-)/u;
const LEAKED_VALUE = /\$\{(?:String\(error\)\}|JSON\.stringify\((?:body|payload|secret|token))/u;
const PAIR_LINE_WINDOW = 12;
const PAIR_SIMILARITY_LIMIT = 0.93;

interface FoundMessage {
  kind: string | undefined;
  line: number;
  message: string;
  where: string;
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []),
    nested = await Promise.all(
      entries.map(async (entry) => {
        if (entry.isDirectory()) {
          return entry.name.startsWith(".tmp-") || entry.name === "fixtures"
            ? []
            : walk(join(dir, entry.name));
        }
        return entry.name.endsWith(".ts") &&
          !entry.name.includes(".test.") &&
          !entry.name.includes(".test-helpers.") &&
          !entry.name.includes(".test-contract.") &&
          !entry.name.includes(".bench.") &&
          !entry.name.includes(".tla.")
          ? [join(dir, entry.name)]
          : [];
      }),
    );
  return nested.flat();
}

async function sourceFiles(): Promise<string[]> {
  const packagesDir = join(here, "..", ".."),
    packages = await readdir(packagesDir, { withFileTypes: true }),
    perPackage = await Promise.all(
      packages
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => walk(join(packagesDir, entry.name, "src"))),
    );
  return perPackage.flat().toSorted();
}

function messagesIn(file: string, source: string): FoundMessage[] {
  const found: FoundMessage[] = [],
    collect = (pattern: RegExp): void => {
      for (const match of source.matchAll(pattern)) {
        found.push({
          kind: match.groups?.kind,
          line: source.slice(0, match.index).split("\n").length,
          message: match.groups?.message ?? "",
          where: `${file}:${source.slice(0, match.index).split("\n").length}`,
        });
      }
    };
  collect(MESSAGE);
  if (source.includes("function declarationProblemMessage")) {
    collect(PROBLEM_DETAIL);
  }
  return found.toSorted((a, b) => a.line - b.line);
}

function splitMessage(message: string): { chunks: string[]; expressions: string[] } {
  const chunks: string[] = [],
    expressions: string[] = [];
  let index = 0;
  while (index < message.length) {
    const start = message.indexOf("${", index);
    if (start === -1) {
      chunks.push(message.slice(index));
      break;
    }
    chunks.push(message.slice(index, start));
    let depth = 1,
      end = start + 2;
    while (end < message.length && depth > 0) {
      if (message.charAt(end) === "{") {
        depth += 1;
      } else if (message.charAt(end) === "}") {
        depth -= 1;
      }
      end += 1;
    }
    expressions.push(message.slice(start + 2, end - 1).trim());
    index = end;
  }
  if (chunks.length === expressions.length) {
    chunks.push("");
  }
  return { chunks, expressions };
}

function styleViolations(found: FoundMessage): string[] {
  const { chunks } = splitMessage(found.message),
    violations: string[] = [],
    first = chunks[0] ?? "",
    last = chunks.at(-1) ?? "";
  if (/^[A-Z]/u.test(first) && !CAPITALIZED_SUBJECTS.test(first)) {
    violations.push(`${found.where} starts capitalized: ${first.slice(0, 60)}`);
  }
  for (const chunk of chunks.slice(1)) {
    if (/^ [A-Z]/u.test(chunk) && !CAPITALIZED_SUBJECTS.test(chunk.slice(1))) {
      violations.push(`${found.where} capitalizes after an interpolation: ${chunk.slice(0, 60)}`);
    }
  }
  if (last.endsWith(".") && !last.endsWith("...")) {
    violations.push(`${found.where} ends with a period: ${found.message.slice(-60)}`);
  }
  if (LEAKED_VALUE.test(found.message)) {
    violations.push(`${found.where} echoes a value that stays out of messages`);
  }
  return violations;
}

function unwrapped(expression: string): string {
  return expression
    .replace(/^String\((?<inner>[\s\S]*)\)$/u, "$<inner>")
    .replace(/^JSON\.stringify\((?<inner>[\s\S]*)\)$/u, "$<inner>")
    .replace(/^typeof\s+/u, "");
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current.push(
        Math.min(
          (previous[j] ?? 0) + 1,
          (current[j - 1] ?? 0) + 1,
          (previous[j - 1] ?? 0) + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

function pairViolation(a: FoundMessage, b: FoundMessage): string | null {
  const splitA = splitMessage(a.message),
    splitB = splitMessage(b.message),
    staticA = splitA.chunks.join("\u0000"),
    staticB = splitB.chunks.join("\u0000");
  if (staticA === staticB) {
    const expressionsA = splitA.expressions.map(unwrapped),
      expressionsB = splitB.expressions.map(unwrapped);
    return JSON.stringify(expressionsA) === JSON.stringify(expressionsB)
      ? null
      : `${a.where} and ${b.where} interpolate different values in one wording`;
  }
  const similarity = 1 - editDistance(staticA, staticB) / Math.max(staticA.length, staticB.length);
  return similarity > PAIR_SIMILARITY_LIMIT
    ? `${a.where} and ${b.where} carry near-identical TypeError and Error wordings: ${a.message.slice(0, 60)} / ${b.message.slice(0, 60)}`
    : null;
}

function pairViolations(messages: FoundMessage[]): { identical: number; violations: string[] } {
  const constructions = messages.filter(
      (found) => found.kind === "TypeError" || found.kind === "Error",
    ),
    violations: string[] = [];
  let identical = 0;
  for (const [index, a] of constructions.entries()) {
    const b = constructions[index + 1];
    if (b !== undefined && a.kind !== b.kind && b.line - a.line <= PAIR_LINE_WINDOW) {
      if (a.message === b.message) {
        identical += 1;
      } else {
        const violation = pairViolation(a, b);
        if (violation !== null) {
          violations.push(violation);
        }
      }
    }
  }
  return { identical, violations };
}

describe("diagnostic message style", () => {
  it("keeps every error message in the shared form across all packages", async () => {
    const files = await sourceFiles(),
      sources = await Promise.all(files.map(async (file) => readFile(file, "utf8"))),
      violations: string[] = [];
    let checked = 0,
      identicalPairs = 0;
    for (const [index, file] of files.entries()) {
      const messages = messagesIn(file, sources[index] ?? "");
      checked += messages.length;
      for (const message of messages) {
        violations.push(...styleViolations(message));
      }
      const pairs = pairViolations(messages);
      identicalPairs += pairs.identical;
      violations.push(...pairs.violations);
    }
    expect(checked).toBeGreaterThan(900);
    expect(identicalPairs).toBeGreaterThan(20);
    const normalized = violations.map((violation) =>
      violation.replaceAll(/\S*?(?<pkg>packages\/)/gu, "$<pkg>"),
    );
    expect(normalized.toSorted()).toEqual(
      [
        "packages/frontend/src/client/api-client.ts:176 starts capitalized: EventSource cannot send custom headers",
        "packages/frontend/src/config-images.ts:102 and packages/frontend/src/config-images.ts:107 interpolate different values in one wording",
        "packages/frontend/src/config-images.ts:29 and packages/frontend/src/config-images.ts:32 interpolate different values in one wording",
        "packages/frontend/src/config-pwa.ts:55 and packages/frontend/src/config-pwa.ts:58 carry near-identical TypeError and Error wordings: " +
          "$" +
          '{name} must be a root-relative path such as "/offline" / $' +
          '{name} must be a root-relative path such as "/offline": $' +
          "{v",
        "packages/i18n/src/message.ts:138 echoes a value that stays out of messages",
        "packages/stores/src/password-reset-sql.ts:33 and packages/stores/src/password-reset-sql.ts:38 carry near-identical TypeError and Error wordings: " +
          "$" +
          "{kind} row (userId $" +
          "{shown(row.userId)}) is corrupt: userId / $" +
          "{kind} row (userId $" +
          "{shown(row.userId)}) is corrupt: epoch ",
      ].toSorted(),
    );
  });
});
