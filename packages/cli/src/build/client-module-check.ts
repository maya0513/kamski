import { isNode, type AstNode } from "./ast-node.ts";
import { parseModuleProgram } from "./parse-module.ts";

const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

function nodeOf(value: unknown): AstNode | null {
  return isNode(value) ? value : null;
}

function identifierName(node: AstNode | null): string | null {
  return node?.type === "Identifier" && typeof node.name === "string" ? node.name : null;
}

function literalString(node: AstNode | null): string | null {
  if (node === null) {
    return null;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (
    node.type === "TemplateLiteral" &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis) &&
    node.quasis.length === 1
  ) {
    const quasi = nodeOf(node.quasis[0]);
    const cooked = (quasi?.value as { cooked?: unknown } | undefined)?.cooked;
    return typeof cooked === "string" ? cooked : null;
  }
  return null;
}

function unwrapChain(node: AstNode | null): AstNode | null {
  let current = node;
  while (current?.type === "ChainExpression") {
    current = nodeOf(current.expression);
  }
  return current;
}

function memberParts(node: AstNode): {
  computed: boolean;
  object: AstNode | null;
  property: AstNode | null;
} {
  return {
    computed: node.computed === true,
    object: unwrapChain(nodeOf(node.object)),
    property: nodeOf(node.property),
  };
}

function propertyName(node: AstNode): string | null {
  const { computed, property } = memberParts(node);
  if (!computed) {
    return identifierName(property) ?? (property?.type === "PrivateIdentifier" ? "#private" : null);
  }
  return literalString(property);
}

function isImportMeta(node: AstNode | null): boolean {
  return (
    node?.type === "MetaProperty" &&
    identifierName(nodeOf(node.meta)) === "import" &&
    identifierName(nodeOf(node.property)) === "meta"
  );
}

function isProcessObject(node: AstNode | null): boolean {
  if (identifierName(node) === "process") {
    return true;
  }
  if (node?.type === "MemberExpression") {
    return propertyName(node) === "process";
  }
  return false;
}

function envLabelForMember(node: AstNode): string | null {
  const { computed, object, property } = memberParts(node);
  const name = propertyName(node);
  if (isImportMeta(object)) {
    if (
      name === "env" ||
      (computed && literalString(property) === null && property?.type !== "PrivateIdentifier")
    ) {
      return "import.meta.env";
    }
    return null;
  }
  if (isProcessObject(object)) {
    if (
      name === "env" ||
      (computed && literalString(property) === null && property?.type !== "PrivateIdentifier")
    ) {
      return "process.env";
    }
  }
  return null;
}

function patternEnvLabel(pattern: AstNode | null, init: AstNode | null): string | null {
  if (pattern?.type !== "ObjectPattern") {
    return null;
  }
  const label = isImportMeta(init)
    ? "import.meta.env"
    : isProcessObject(init)
      ? "process.env"
      : null;
  if (label === null || !Array.isArray(pattern.properties)) {
    return null;
  }
  for (const entry of pattern.properties) {
    const property = nodeOf(entry);
    if (property === null || property.type === "RestElement") {
      continue;
    }
    const key = nodeOf(property.key);
    const name =
      property.computed === true ? literalString(key) : (identifierName(key) ?? literalString(key));
    if (name === "env" || (property.computed === true && name === null)) {
      return label;
    }
  }
  return null;
}

interface CheckState {
  id: string;
}

function failEnv(state: CheckState, label: string): never {
  throw new Error(
    `browser modules must not read environment values (${label} in ${state.id}): pass public values through page props or the generated client`,
  );
}

function failCodegen(state: CheckState, label: string): never {
  throw new Error(
    `browser modules must not generate code at runtime (${label} in ${state.id}): write the code directly instead of evaluating it`,
  );
}

function checkGlob(state: CheckState, node: AstNode): void {
  const args = Array.isArray(node.arguments) ? node.arguments : [];
  const first = nodeOf(args[0]);
  const ok =
    literalString(first) !== null ||
    (first?.type === "ArrayExpression" &&
      Array.isArray(first.elements) &&
      first.elements.length > 0 &&
      first.elements.every((element) => literalString(nodeOf(element)) !== null));
  if (!ok) {
    throw new Error(
      `import.meta.glob patterns in browser modules must be literal strings (${state.id}): write each pattern as a string literal`,
    );
  }
}

function isGlobalObject(node: AstNode | null): boolean {
  const name = identifierName(node);
  return name === "globalThis" || name === "window" || name === "self";
}

function visit(
  state: CheckState,
  node: AstNode,
  parent: AstNode | null,
  parentKey: string | null,
): void {
  if (node.type === "ImportExpression") {
    if (literalString(nodeOf(node.source)) === null) {
      throw new Error(
        `dynamic imports in browser modules must use a literal specifier (${state.id}): write the module path as a string literal`,
      );
    }
  }
  if (node.type === "CallExpression") {
    const callee = unwrapChain(nodeOf(node.callee));
    if (callee?.type === "MemberExpression") {
      const { object } = memberParts(callee);
      const name = propertyName(callee);
      if (isImportMeta(object) && (name === "glob" || name === "globEager")) {
        checkGlob(state, node);
      }
      if (isGlobalObject(object) && (name === "eval" || name === "Function")) {
        failCodegen(state, name);
      }
    }
  }
  if (node.type === "MemberExpression") {
    const label = envLabelForMember(node);
    if (label !== null) {
      failEnv(state, label);
    }
    const { object } = memberParts(node);
    const name = propertyName(node);
    if (isGlobalObject(object) && name === "eval") {
      failCodegen(state, "eval");
    }
  }
  if (node.type === "VariableDeclarator") {
    const label = patternEnvLabel(nodeOf(node.id), unwrapChain(nodeOf(node.init)));
    if (label !== null) {
      failEnv(state, label);
    }
  }
  if (node.type === "AssignmentExpression") {
    const label = patternEnvLabel(nodeOf(node.left), unwrapChain(nodeOf(node.right)));
    if (label !== null) {
      failEnv(state, label);
    }
  }
  if (node.type === "Identifier" && (node.name === "eval" || node.name === "Function")) {
    const label = node.name;
    const exempt =
      parent === null ||
      (parent.type === "MemberExpression" &&
        parentKey === "property" &&
        parent.computed !== true) ||
      ((parent.type === "Property" ||
        parent.type === "MethodDefinition" ||
        parent.type === "PropertyDefinition") &&
        parentKey === "key" &&
        parent.computed !== true) ||
      parent.type === "ImportSpecifier" ||
      parent.type === "ImportDefaultSpecifier" ||
      parent.type === "ImportNamespaceSpecifier" ||
      parent.type === "ExportSpecifier" ||
      parent.type === "TSTypeReference" ||
      (parent.type === "BinaryExpression" &&
        parent.operator === "instanceof" &&
        parentKey === "right") ||
      (label === "Function" &&
        !(
          (parent.type === "CallExpression" || parent.type === "NewExpression") &&
          parentKey === "callee"
        ));
    if (!exempt) {
      failCodegen(state, label);
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (isNode(entry)) {
          visit(state, entry, node, key);
        }
      }
    } else if (isNode(value)) {
      visit(state, value, node, key);
    }
  }
}

export async function assertClientModule(args: {
  code: string;
  frameworkPaths?: readonly string[] | undefined;
  id: string;
}): Promise<void> {
  const id = (args.id.split("?")[0] ?? args.id).split("\\").join("/");
  if (id.includes("/node_modules/") || id.includes("/.kamski/")) {
    return;
  }
  for (const frameworkPath of args.frameworkPaths ?? []) {
    const normalized = frameworkPath.split("\\").join("/");
    if (id === normalized || id.startsWith(`${normalized}/`)) {
      return;
    }
  }
  if (!CODE_EXTENSIONS.some((extension) => id.endsWith(extension))) {
    return;
  }
  let program: AstNode | undefined;
  try {
    program = parseModuleProgram(args.code, id);
  } catch (error) {
    throw new Error(
      `the client boundary check cannot parse ${id}: fix the syntax error so the module can be checked`,
      { cause: error },
    );
  }
  visit({ id }, program, null, null);
}
