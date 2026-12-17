import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { here } from "./fixture.test-helpers.ts";

const MESSAGE =
  /(?:new (?:Error|TypeError|RangeError)|create(?:Serialize|Api|DeclaredApi|Validation|SseEventValidation)Error)\(\s*(?<quote>["'`])(?<message>(?:(?!\k<quote>)[\s\S]){0,500}?)\k<quote>/gu;
const CAPITALIZED_SUBJECTS = /^(?:CBOR|ES256|RS256|APP_SECRET|AsyncBoundary|ImageData|__Host-)/u;
const LEAKED_VALUE = /\$\{(?:String\(error\)\}|JSON\.stringify\((?:body|payload|secret|token))/u;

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
          !entry.name.includes(".tla.") &&
          entry.name !== "test-helpers.ts"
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

describe("diagnostic message style", () => {
  it("keeps every error message in the shared form across all packages", async () => {
    const files = await sourceFiles(),
      sources = await Promise.all(files.map(async (file) => readFile(file, "utf8"))),
      violations: string[] = [];
    let checked = 0;
    for (const [index, file] of files.entries()) {
      const source = sources[index] ?? "";
      for (const match of source.matchAll(MESSAGE)) {
        checked += 1;
        const message = match.groups?.message ?? "",
          firstChunk = message.split("${")[0] ?? "",
          line = source.slice(0, match.index).split("\n").length,
          where = `${file}:${line}`;
        if (/^[A-Z]/u.test(firstChunk) && !CAPITALIZED_SUBJECTS.test(firstChunk)) {
          violations.push(`${where} starts capitalized: ${firstChunk.slice(0, 60)}`);
        }
        if (!message.includes("${") && message.endsWith(".") && !message.endsWith("...")) {
          violations.push(`${where} ends with a period: ${message.slice(-60)}`);
        }
        if (LEAKED_VALUE.test(message)) {
          violations.push(`${where} echoes a value that stays out of messages`);
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(violations).toEqual([]);
  });
});
