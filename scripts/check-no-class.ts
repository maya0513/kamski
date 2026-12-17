import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const skipped = new Set([".git", ".kamski", ".local", "artifacts", "coverage", "dist", "node_modules"]);
const extensions = [".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"];
const cliRequire = createRequire(join(root, "packages", "cli", "package.json"));
const babel = cliRequire("@babel/core") as {
  parseSync(code: string, options: Record<string, unknown>): { program: unknown } | null;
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
  const parsed = babel.parseSync(readFileSync(file, "utf8"), {
    configFile: false,
    filename: file,
    parserOpts: {
      plugins: [
        "typescript",
        ...(file.endsWith(".tsx") || file.endsWith(".jsx") ? ["jsx"] : []),
        ["decorators", { version: "2023-11" }],
      ],
    },
    sourceType: "unambiguous",
  });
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
      const loc = value.loc as { start: { line: number } };
      lines.push(loc.start.line);
    }
    for (const [key, entry] of Object.entries(value)) {
      if (key !== "loc" && key !== "range" && key !== "__clone") {
        visit(entry);
      }
    }
  };
  visit(parsed?.program);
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
