import {
  identifierName,
  isNode,
  literalString,
  memberParts,
  nodeOf,
  propertyName,
  unwrapChain,
  type AstNode,
} from "./ast-node.ts";
import {
  checkClientEnvKey,
  collectEnvImports,
  isClientEnvObject,
  type ClientEnvCheckState,
} from "./client-env-check.ts";
import { parseModuleProgram } from "./parse-module.ts";
import { comparisonPath } from "./shared.ts";

const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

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

type CheckState = ClientEnvCheckState;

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
  const args = node.arguments as unknown[];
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
  if (node.type === "CallExpression" || node.type === "NewExpression") {
    const callee = unwrapChain(nodeOf(node.callee));
    if (callee?.type === "MemberExpression") {
      const { object } = memberParts(callee);
      const name = propertyName(callee);
      if (isImportMeta(object) && (name === "glob" || name === "globEager")) {
        checkGlob(state, node);
      }
    }
  }
  if (node.type === "MemberExpression") {
    if (isClientEnvObject(state, memberParts(node).object)) {
      checkClientEnvKey(state, propertyName(node));
    }
    const label = envLabelForMember(node);
    if (label !== null) {
      failEnv(state, label);
    }
    const { object } = memberParts(node);
    const name = propertyName(node);
    if (isGlobalObject(object) && (name === "eval" || name === "Function")) {
      failCodegen(state, name);
    }
  }
  if (node.type === "VariableDeclarator") {
    const pattern = nodeOf(node.id);
    if (pattern?.type === "ObjectPattern" && isClientEnvObject(state, nodeOf(node.init))) {
      for (const entry of pattern.properties as unknown[]) {
        const property = nodeOf(entry) as AstNode;
        if (property.type === "RestElement") {
          checkClientEnvKey(state, null);
        } else {
          const key = nodeOf(property.key);
          checkClientEnvKey(
            state,
            property.computed === true
              ? literalString(key)
              : (identifierName(key) ?? literalString(key)),
          );
        }
      }
    }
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
        parent.type === "PropertyDefinition" ||
        parent.type === "TSMethodSignature" ||
        parent.type === "TSPropertySignature" ||
        parent.type === "ImportAttribute") &&
        parentKey === "key" &&
        parent.computed !== true) ||
      (parent.type === "TSEnumMember" && parentKey === "id") ||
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
  clientEnvKeys?: readonly string[] | undefined;
  code: string;
  envKeys?: readonly string[] | undefined;
  frameworkPaths?: readonly string[] | undefined;
  id: string;
}): Promise<void> {
  const id = (args.id.split("?")[0] as string).split("\\").join("/");
  if (id.includes("/node_modules/") || id.includes("/.kamski/")) {
    return;
  }
  const comparisonId = comparisonPath(id);
  for (const frameworkPath of args.frameworkPaths ?? []) {
    const normalized = comparisonPath(frameworkPath);
    if (comparisonId === normalized || comparisonId.startsWith(`${normalized}/`)) {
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
  const imports = collectEnvImports(program);
  visit(
    {
      accessorNames: imports.accessorNames,
      clientEnvKeys: args.clientEnvKeys === undefined ? null : new Set(args.clientEnvKeys),
      envKeys: new Set(args.envKeys),
      hookNames: imports.hookNames,
      id,
      namespaceNames: imports.namespaceNames,
    },
    program,
    null,
    null,
  );
}
