import { parse } from "@babel/parser";
import type { Plugin } from "vite";

const SCRIPT_FILE = /\.(?:c|m)?(?:t|j)sx?$/u;
const COMPONENT_NAME = /^[A-Z]/u;
const REGISTERED = /\$Refresh(?:Reg|Sig)\$\(/u;
const COMPONENT_INIT = new Set(["ArrowFunctionExpression", "CallExpression", "FunctionExpression"]);

interface AstNode {
  type: string;
  [key: string]: unknown;
}

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function componentName(node: AstNode | null): string | null {
  if (node?.type !== "Identifier") {
    return null;
  }
  const name = node.name as string;
  return COMPONENT_NAME.test(name) ? name : null;
}

function collectVariable(node: AstNode, names: Set<string>): void {
  for (const declaration of node.declarations as AstNode[]) {
    const name = componentName(declaration.id as AstNode);
    if (name !== null && isNode(declaration.init) && COMPONENT_INIT.has(declaration.init.type)) {
      names.add(name);
    }
  }
}

function collectStatement(node: AstNode, names: Set<string>): void {
  if (node.type === "FunctionDeclaration") {
    const name = componentName(node.id as AstNode | null);
    if (name !== null) {
      names.add(name);
    }
    return;
  }
  if (node.type === "VariableDeclaration") {
    collectVariable(node, names);
    return;
  }
  if (node.type === "ExportNamedDeclaration" && isNode(node.declaration)) {
    collectStatement(node.declaration, names);
    return;
  }
  if (node.type === "ExportDefaultDeclaration") {
    const declaration = node.declaration as AstNode;
    if (declaration.type === "FunctionDeclaration") {
      collectStatement(declaration, names);
      return;
    }
    const name = componentName(declaration);
    if (name !== null) {
      names.add(name);
    }
  }
}

function parseBody(code: string): AstNode[] | null {
  try {
    return parse(code, {
      plugins: ["jsx", "typescript"],
      sourceType: "module",
    }).program.body as unknown as AstNode[];
  } catch {
    return null;
  }
}

function componentNames(code: string): string[] {
  const body = parseBody(code);
  if (body === null) {
    return [];
  }
  const names = new Set<string>();
  for (const statement of body) {
    collectStatement(statement, names);
  }
  return [...names];
}

export function refreshFallbackPlugin(): Plugin {
  return {
    apply: "serve",
    name: "kamski-refresh-fallback",
    transform(code, id, options): { code: string; map: null } | null {
      const ssr = options.ssr === true;
      if (
        ssr ||
        !SCRIPT_FILE.test(id) ||
        id.includes("node_modules") ||
        id.includes("?worker") ||
        REGISTERED.test(code)
      ) {
        return null;
      }
      const names = componentNames(code);
      if (names.length === 0) {
        return null;
      }
      const registrations = names
        .map((name) => `$RefreshReg$(${name}, ${JSON.stringify(name)});`)
        .join("\n");
      return { code: `${code}\n${registrations}\n`, map: null };
    },
  };
}
