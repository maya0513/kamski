import type { Plugin } from "vite";
import { childNodes, isNode, type AstNode } from "../build/ast-node.ts";
import { parseModuleProgram } from "../build/parse-module.ts";

function identifierName(node: unknown): string | null {
  return isNode(node) && node.type === "Identifier" && typeof node.name === "string"
    ? node.name
    : null;
}

function isComponentName(name: string): boolean {
  return /^[A-Z]/u.test(name);
}

function collectComponents(code: string, id: string): string[] {
  let program: AstNode | undefined;
  try {
    program = parseModuleProgram(code, id);
  } catch {
    return [];
  }
  const names: string[] = [];
  const add = (name: string | null): void => {
    if (name !== null && isComponentName(name) && !names.includes(name)) {
      names.push(name);
    }
  };
  const visitDeclaration = (node: AstNode): void => {
    if (node.type === "FunctionDeclaration") {
      add(identifierName(node.id));
    } else if (node.type === "VariableDeclaration") {
      for (const declaration of childNodes(node)) {
        if (declaration.type !== "VariableDeclarator") {
          continue;
        }
        const { init } = declaration;
        if (
          isNode(init) &&
          (init.type === "ArrowFunctionExpression" ||
            init.type === "FunctionExpression" ||
            init.type === "CallExpression")
        ) {
          add(identifierName(declaration.id));
        }
      }
    }
  };
  for (const statement of childNodes(program)) {
    if (
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
    ) {
      const { declaration } = statement;
      if (isNode(declaration)) {
        visitDeclaration(declaration);
        if (declaration.type === "Identifier") {
          add(identifierName(declaration));
        }
      }
    } else {
      visitDeclaration(statement);
    }
  }
  return names;
}

export function refreshFallbackPlugin(): Plugin {
  return {
    apply: "serve",
    name: "kamski-refresh-fallback",
    transform(
      code: string,
      id: string,
      options?: boolean | { ssr?: boolean | undefined },
    ): { code: string; map: null } | null {
      const ssr = typeof options === "boolean" ? options : options?.ssr === true;
      if (
        ssr ||
        id.includes("?") ||
        id.includes("/node_modules/") ||
        !/\.(?:tsx|ts|jsx|js|mts|mjs)$/u.test(id) ||
        code.includes("$RefreshReg$") ||
        code.includes("$RefreshSig$")
      ) {
        return null;
      }
      const names = collectComponents(code, id);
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
