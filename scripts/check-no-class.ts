import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const skipped = new Set([".git", ".kamski", ".local", "_build", "artifacts", "coverage", "dist", "node_modules", "target"]);
const extensions = [".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"];
const cliRequire = createRequire(join(root, "packages", "cli", "package.json"));
const parser = cliRequire("vite") as {
  parseSync(
    filename: string,
    code: string,
    options: Record<string, unknown>,
  ): { errors: { codeframe: string | null; message: string }[]; program: unknown };
};

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skipped.has(entry.name)) {
        found.push(...sourceFiles(join(dir, entry.name)));
      }
    } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function classLines(file: string): number[] {
  const code = readFileSync(file, "utf8"),
    parsed = parser.parseSync(file, code, { preserveParens: false, sourceType: "unambiguous" }),
    failure = parsed.errors[0];
  if (failure !== undefined) {
    throw new Error(
      `cannot parse ${relative(root, file)} for the class check: ${failure.codeframe ?? failure.message}`,
    );
  }
  const lines: number[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        visit(entry);
      }
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    if (value.type === "ClassDeclaration" || value.type === "ClassExpression") {
      lines.push(code.slice(0, value.start as number).split("\n").length);
    }
    for (const [key, entry] of Object.entries(value)) {
      if (key !== "start" && key !== "end") {
        visit(entry);
      }
    }
  };
  visit(parsed.program);
  return lines;
}

const violations: string[] = [];
for (const file of sourceFiles(root).toSorted()) {
  for (const line of classLines(file)) {
    violations.push(`${relative(root, file)}:${line}`);
  }
}

if (violations.length > 0) {
  console.error(
    `class declarations and expressions are forbidden; use plain data, pure functions, closures, and factory functions instead:\n${violations.join("\n")}`,
  );
  process.exit(1);
}
console.log("no class declarations or expressions in the repository");
