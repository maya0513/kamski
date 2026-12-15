import { errorMessage } from "@kamski-js/core/internal";
import { posixPath } from "./posix-path.ts";

export const CODE_FILE = /\.(?:ts|tsx|js|jsx|mts|mjs|cts|cjs|json)$/u;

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

function child(node: AstNode, key: string): AstNode {
  return node[key] as AstNode;
}

function identifierName(node: AstNode): string | null {
  return node.type === "Identifier" ? (node.name as string) : null;
}

function literalText(node: AstNode): string | null {
  if (node.type === "StringLiteral" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral" && Array.isArray(node.expressions)) {
    if (node.expressions.length > 0 || !Array.isArray(node.quasis)) {
      return null;
    }
    const quasi = node.quasis[0] as AstNode;
    return (quasi.value as AstNode).raw as string;
  }
  return null;
}

function memberName(node: AstNode): string | null {
  const property = child(node, "property");
  return node.computed === true ? literalText(property) : identifierName(property);
}

function isImportMeta(node: AstNode): boolean {
  return (
    node.type === "MetaProperty" &&
    identifierName(child(node, "meta")) === "import" &&
    identifierName(child(node, "property")) === "meta"
  );
}

function envSourceLabel(node: AstNode): string | null {
  if (isImportMeta(node)) {
    return "import.meta.env";
  }
  if (identifierName(node) === "process") {
    return "process.env";
  }
  if (
    (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") &&
    memberName(node) === "process"
  ) {
    return "process.env";
  }
  return null;
}

function isGlobalObject(node: AstNode): boolean {
  const name = identifierName(node);
  return name === "globalThis" || name === "window" || name === "self";
}

function isLiteralSpecifier(node: AstNode): boolean {
  return literalText(node) !== null;
}

function isLiteralGlob(node: AstNode | undefined): boolean {
  if (node === undefined) {
    return false;
  }
  if (isLiteralSpecifier(node)) {
    return true;
  }
  return (
    node.type === "ArrayExpression" &&
    Array.isArray(node.elements) &&
    node.elements.every((element) => isNode(element) && isLiteralSpecifier(element))
  );
}

function patternReadsEnv(pattern: AstNode): boolean {
  if (pattern.type !== "ObjectPattern" || !Array.isArray(pattern.properties)) {
    return false;
  }
  return pattern.properties.some((property) => {
    if (!isNode(property) || property.type !== "ObjectProperty") {
      return false;
    }
    const key = child(property, "key");
    if (property.computed === true) {
      const text = literalText(key);
      return text === "env" || text === null;
    }
    return identifierName(key) === "env";
  });
}

const EVAL_SKIP_PARENTS: ReadonlySet<string> = new Set(["ImportSpecifier", "ExportSpecifier"]);

function isEvalReference(node: AstNode, parent: AstNode, key: string): boolean {
  if (identifierName(node) !== "eval") {
    return false;
  }
  if (EVAL_SKIP_PARENTS.has(parent.type)) {
    return false;
  }
  if (
    (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
    key === "property" &&
    parent.computed !== true
  ) {
    return false;
  }
  if (
    (parent.type === "ObjectProperty" || parent.type === "ObjectMethod") &&
    key === "key" &&
    parent.computed !== true &&
    parent.shorthand !== true
  ) {
    return false;
  }
  if (parent.type === "ClassMethod" || parent.type === "ClassProperty") {
    return key !== "key" || parent.computed === true;
  }
  return true;
}

interface Frame {
  id: string;
  key: string;
  parent: AstNode;
}

function fail(context: Frame, message: string): never {
  throw new Error(`kamski build: ${message}`);
}

function envFail(context: Frame, label: string): never {
  return fail(
    context,
    `the browser bundle must not read environment values (${label} in ${context.id}): environment values stay on the server, and public values reach browser code through page props or the generated client #kamski/client`,
  );
}

function runtimeCodeFail(context: Frame, form: string): never {
  return fail(
    context,
    `the browser bundle must not generate code at runtime (${form} in ${context.id}): browser code declares its behavior statically`,
  );
}

function checkPattern(node: AstNode, context: Frame): void {
  if (node.type === "VariableDeclarator" && patternReadsEnv(child(node, "id"))) {
    const label = envSourceLabel(child(node, "init"));
    if (label !== null) {
      envFail(context, label);
    }
  }
  if (node.type === "AssignmentExpression" && patternReadsEnv(child(node, "left"))) {
    const label = envSourceLabel(child(node, "right"));
    if (label !== null) {
      envFail(context, label);
    }
  }
}

function checkNode(node: AstNode, context: Frame): void {
  if (node.type === "Identifier" && isEvalReference(node, context.parent, context.key)) {
    runtimeCodeFail(context, "eval");
  }
  if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
    const object = child(node, "object"),
      name = memberName(node),
      label = envSourceLabel(object);
    if (label !== null && (name === "env" || (node.computed === true && name === null))) {
      envFail(context, label);
    }
    if (name === "eval" && isGlobalObject(object)) {
      runtimeCodeFail(context, "eval");
    }
  }
  checkPattern(node, context);
  if (node.type === "ImportExpression" && !isLiteralSpecifier(child(node, "source"))) {
    fail(
      context,
      `the browser bundle must declare dynamic imports with a literal specifier in ${context.id}: an assembled specifier reaches modules the boundary check cannot see, and server data reaches browser code through the generated client #kamski/client`,
    );
  }
  if (
    node.type === "CallExpression" ||
    node.type === "OptionalCallExpression" ||
    node.type === "NewExpression"
  ) {
    checkCall(node, context);
  }
}

function checkCall(node: AstNode, context: Frame): void {
  const callee = child(node, "callee"),
    args = node.arguments as unknown[],
    first = args[0] as AstNode | undefined;
  if (
    identifierName(callee) === "Function" ||
    ((callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
      memberName(callee) === "Function" &&
      isGlobalObject(child(callee, "object")))
  ) {
    runtimeCodeFail(context, "Function");
  }
  if (
    (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
    isImportMeta(child(callee, "object")) &&
    (memberName(callee) === "glob" || memberName(callee) === "globEager") &&
    !isLiteralGlob(first)
  ) {
    fail(
      context,
      `the browser bundle must declare import.meta.glob patterns as literal strings in ${context.id}: an assembled pattern reaches modules the boundary check cannot see`,
    );
  }
}

const SKIP_KEYS: ReadonlySet<string> = new Set([
  "loc",
  "range",
  "start",
  "end",
  "comments",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

function walkValue(value: unknown, frame: Frame): void {
  if (isNode(value)) {
    walk(value, frame);
  } else if (Array.isArray(value)) {
    for (const element of value) {
      if (isNode(element)) {
        walk(element, frame);
      }
    }
  }
}

function walk(node: AstNode, context: Frame): void {
  checkNode(node, context);
  for (const [childKey, value] of Object.entries(node)) {
    if (!SKIP_KEYS.has(childKey)) {
      walkValue(value, { id: context.id, key: childKey, parent: node });
    }
  }
}

type ParseSync = (code: string, options: Record<string, unknown>) => { program: AstNode } | null;

let parseSyncPromise: Promise<ParseSync> | null = null;

const loadParseSync = async (): Promise<ParseSync> => {
  parseSyncPromise ??= import("@babel/core").then(
    (babel) => babel.parseSync as unknown as ParseSync,
  );
  return parseSyncPromise;
};

function parseProgram(parseSync: ParseSync, code: string, id: string): AstNode {
  try {
    const parsed = parseSync(code, {
      configFile: false,
      sourceType: "module",
      parserOpts: { plugins: ["typescript", "jsx", ["decorators", { version: "2023-11" }]] },
    }) as { program: AstNode };
    return parsed.program;
  } catch (error) {
    throw new Error(
      `kamski build: the browser bundle boundary check cannot parse ${id}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

function isFrameworkModule(id: string, frameworkPaths: readonly string[]): boolean {
  return frameworkPaths.some((path) => {
    const normalized = posixPath(path);
    return id === normalized || id.startsWith(`${normalized}/`);
  });
}

export async function assertClientModule(args: {
  code: string;
  id: string;
  frameworkPaths?: readonly string[] | undefined;
}): Promise<void> {
  const id = args.id.replace(/\?.*$/u, "");
  if (
    id.split(/[\\/]/u).includes("node_modules") ||
    id.split(/[\\/]/u).includes(".kamski") ||
    !CODE_FILE.test(id) ||
    id.endsWith(".json") ||
    isFrameworkModule(id, args.frameworkPaths ?? [])
  ) {
    return;
  }
  const parseSync = await loadParseSync(),
    program = parseProgram(parseSync, args.code, id);
  walk(program, { id, key: "", parent: program });
}
