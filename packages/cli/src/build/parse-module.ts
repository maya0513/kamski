import { parseSync } from "vite";
import type { AstNode } from "./ast-node.ts";

interface ParseLabel {
  end: number;
  start: number;
}

interface ParseErrorEntry {
  labels?: ParseLabel[] | undefined;
  message: string;
}

function langFor(filename: string): "js" | "jsx" | "ts" | "tsx" {
  if (filename.endsWith(".tsx")) {
    return "tsx";
  }
  if (filename.endsWith(".jsx")) {
    return "jsx";
  }
  if (/\.(?:ts|mts|cts)$/u.test(filename)) {
    return "ts";
  }
  return "js";
}

function positionOf(code: string, offset: number): string {
  const before = code.slice(0, offset);
  const line = before.split("\n").length;
  const column = offset - (before.lastIndexOf("\n") + 1);
  return `${line}:${column}`;
}

export function parseModuleProgram(code: string, filename: string): AstNode {
  const result = parseSync(filename, code, {
    lang: langFor(filename),
    preserveParens: false,
    sourceType: "module",
  }) as unknown as { errors: ParseErrorEntry[]; program: AstNode };
  const [first] = result.errors;
  if (first !== undefined) {
    const label = first.labels?.[0];
    throw new Error(
      label === undefined ? first.message : `${first.message} (${positionOf(code, label.start)})`,
    );
  }
  return result.program;
}
