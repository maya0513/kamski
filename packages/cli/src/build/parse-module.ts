import { parseSync } from "vite";
import type { AstNode } from "./ast-node.ts";

interface OxcLabel {
  start: number;
}

interface OxcError {
  labels: OxcLabel[];
  message: string;
}

function errorText(code: string, error: OxcError): string {
  const [label] = error.labels;
  if (label === undefined) {
    return error.message;
  }
  const before = code.slice(0, label.start),
    line = before.split("\n").length,
    column = label.start - (before.lastIndexOf("\n") + 1);
  return `${error.message} (${line}:${column})`;
}

export function parseModuleProgram(code: string, filename: string): AstNode {
  const result = parseSync(filename, code, { preserveParens: false, sourceType: "module" });
  const [failure] = result.errors as OxcError[];
  if (failure !== undefined) {
    throw new Error(errorText(code, failure));
  }
  return result.program as unknown as AstNode;
}
