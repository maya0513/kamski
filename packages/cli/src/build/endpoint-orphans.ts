import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { childNodes, isNode, type AstNode } from "./ast-node.ts";
import { parseModuleProgram } from "./parse-module.ts";
import { isRecord, toPosix } from "./shared.ts";

const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".cts", ".cjs"];
const SCRIPT_TO_TS: Readonly<Record<string, string>> = {
  ".cjs": ".cts",
  ".js": ".ts",
  ".jsx": ".tsx",
  ".mjs": ".mts",
};
const DECLARATION_NAME = /^define(?:[A-Z][A-Za-z0-9]*)?Endpoint$/u;
const MENTIONS_DECLARATION = /define(?:[A-Z][A-Za-z0-9]*)?Endpoint/u;
const DECLARATION_SOURCES = new Set(["@kamski-js/auth", "@kamski-js/backend"]);

function isCodeFile(path: string): boolean {
  return CODE_EXTENSIONS.some((extension) => path.endsWith(extension));
}

function isTestFile(path: string): boolean {
  const basename = path.split("/").at(-1) as string;
  return /\.(?:spec|test)\.[^.]+$/u.test(basename) || basename.includes(".test-helpers.");
}

function skippedDirectory(name: string, config: ResolvedKamskiConfig): boolean {
  return (
    name.startsWith(".") ||
    name === "node_modules" ||
    name === "coverage" ||
    name === "test" ||
    name === "tests" ||
    name === config.outDir.split("/").at(-1) ||
    name === config.publicDir.split("/").at(-1)
  );
}

function scanCodeFiles(root: string, config: ResolvedKamskiConfig): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skippedDirectory(entry.name, config)) {
          walk(path);
        }
      } else if (entry.isFile() && isCodeFile(entry.name) && !isTestFile(entry.name)) {
        files.push(path);
      }
    }
  };
  walk(root);
  return files.toSorted();
}

function literalValue(node: unknown): string | null {
  if (!isNode(node)) {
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
    const quasi = node.quasis[0];
    const cooked = isNode(quasi)
      ? (quasi.value as { cooked?: unknown } | undefined)?.cooked
      : undefined;
    return typeof cooked === "string" ? cooked : null;
  }
  return null;
}

function identifierName(node: unknown): string | null {
  return isNode(node) && node.type === "Identifier" && typeof node.name === "string"
    ? node.name
    : null;
}

interface ModuleInfo {
  declarations: string[];
  imports: string[];
}

function analyzeModule(program: AstNode): ModuleInfo {
  const aliases = new Map<string, string>();
  const namespaces = new Set<string>();
  const imports: string[] = [];
  const declarations: string[] = [];
  const body = Array.isArray(program.body) ? program.body : [];
  for (const entry of body) {
    if (!isNode(entry)) {
      continue;
    }
    if (entry.type === "ImportDeclaration") {
      const source = literalValue(entry.source);
      if (source !== null && entry.importKind !== "type") {
        imports.push(source);
      }
      if (source !== null && DECLARATION_SOURCES.has(source) && Array.isArray(entry.specifiers)) {
        for (const specifier of entry.specifiers) {
          if (!isNode(specifier)) {
            continue;
          }
          const local = identifierName(specifier.local);
          if (local === null) {
            continue;
          }
          if (specifier.type === "ImportNamespaceSpecifier") {
            namespaces.add(local);
          } else if (specifier.type === "ImportSpecifier") {
            const imported = identifierName(specifier.imported) ?? literalValue(specifier.imported);
            if (imported !== null && DECLARATION_NAME.test(imported)) {
              aliases.set(local, imported);
            }
          }
        }
      }
    }
    if (
      (entry.type === "ExportAllDeclaration" || entry.type === "ExportNamedDeclaration") &&
      entry.source !== null &&
      entry.source !== undefined
    ) {
      const source = literalValue(entry.source);
      if (source !== null) {
        imports.push(source);
      }
    }
  }
  const visit = (node: AstNode): void => {
    if (node.type === "ImportExpression") {
      const source = literalValue(node.source);
      if (source !== null) {
        imports.push(source);
      }
    }
    if (node.type === "CallExpression") {
      const callee = isNode(node.callee) ? node.callee : null;
      const direct = identifierName(callee);
      let declared: string | null = direct === null ? null : (aliases.get(direct) ?? null);
      if (declared === null && callee?.type === "MemberExpression") {
        const object = identifierName(callee.object);
        const property =
          callee.computed === true
            ? literalValue(callee.property)
            : identifierName(callee.property);
        if (
          object !== null &&
          namespaces.has(object) &&
          property !== null &&
          DECLARATION_NAME.test(property)
        ) {
          declared = property;
        }
      }
      if (declared !== null && !declarations.includes(declared)) {
        declarations.push(declared);
      }
    }
    for (const child of childNodes(node)) {
      visit(child);
    }
  };
  visit(program);
  return { declarations, imports };
}

function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveCandidate(candidate: string): string | null {
  if (fileExists(candidate)) {
    return candidate;
  }
  for (const [script, ts] of Object.entries(SCRIPT_TO_TS)) {
    if (candidate.endsWith(script)) {
      const mapped = `${candidate.slice(0, -script.length)}${ts}`;
      if (fileExists(mapped)) {
        return mapped;
      }
    }
  }
  for (const extension of CODE_EXTENSIONS) {
    if (fileExists(`${candidate}${extension}`)) {
      return `${candidate}${extension}`;
    }
  }
  for (const extension of CODE_EXTENSIONS) {
    const index = join(candidate, `index${extension}`);
    if (fileExists(index)) {
      return index;
    }
  }
  return null;
}

function packageImports(root: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as unknown;
    if (isRecord(parsed) && isRecord(parsed.imports)) {
      return parsed.imports;
    }
  } catch {
    return {};
  }
  return {};
}

function resolveSpecifier(
  root: string,
  importer: string,
  specifier: string,
  imports: Record<string, unknown>,
): string | null {
  if (specifier.startsWith(".")) {
    return resolveCandidate(resolve(dirname(importer), specifier));
  }
  if (!specifier.startsWith("#")) {
    return null;
  }
  for (const [key, target] of Object.entries(imports)) {
    if (typeof target !== "string" || !target.startsWith("./")) {
      continue;
    }
    if (!key.includes("*")) {
      if (key === specifier) {
        return resolveCandidate(join(root, target));
      }
    }
    const [prefix = "", suffix = ""] = key.split("*", 2);
    if (!target.includes("*")) {
      continue;
    }
    if (
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix) &&
      specifier.length >= prefix.length + suffix.length
    ) {
      const captured = specifier.slice(prefix.length, specifier.length - suffix.length);
      return resolveCandidate(join(root, target.replace("*", captured)));
    }
  }
  return null;
}

function variantOf(path: string): string | null {
  for (const extension of CODE_EXTENSIONS) {
    if (path.endsWith(extension)) {
      return `${path.slice(0, -extension.length)}.workers${extension}`;
    }
  }
  return null;
}

function baseOf(path: string): string | null {
  for (const extension of CODE_EXTENSIONS) {
    if (path.endsWith(`.workers${extension}`)) {
      return `${path.slice(0, -`.workers${extension}`.length)}${extension}`;
    }
  }
  return null;
}

export async function assertNoOrphanEndpointDeclarations(args: {
  config: ResolvedKamskiConfig;
  endpointsFiles: readonly string[];
  root: string;
}): Promise<void> {
  const { config, endpointsFiles, root } = args;
  const files = scanCodeFiles(root, config);
  const imports = packageImports(root);
  const infos = new Map<string, ModuleInfo>();
  const parseFailures = new Map<string, Error>();
  const infoOf = (path: string): ModuleInfo | null => {
    const cached = infos.get(path);
    if (cached !== undefined) {
      return cached;
    }
    let source: string | undefined;
    try {
      source = readFileSync(path, "utf8");
    } catch {
      return null;
    }
    try {
      const info = analyzeModule(parseModuleProgram(source, path));
      infos.set(path, info);
      return info;
    } catch (error) {
      parseFailures.set(path, error instanceof Error ? error : new Error(String(error)));
      return null;
    }
  };
  const reachable = new Set<string>();
  const queue: string[] = [];
  const mark = (path: string | null): void => {
    if (path === null || reachable.has(path)) {
      return;
    }
    reachable.add(path);
    queue.push(path);
    mark(variantOf(path) !== null && existsSync(variantOf(path) ?? "") ? variantOf(path) : null);
    mark(baseOf(path) !== null && existsSync(baseOf(path) ?? "") ? baseOf(path) : null);
  };
  for (const file of endpointsFiles) {
    mark(join(root, config.endpointsDir, file));
  }
  while (queue.length > 0) {
    const path = queue.shift() as string;
    if (!isCodeFile(path)) {
      continue;
    }
    const info = infoOf(path);
    if (info === null) {
      continue;
    }
    for (const specifier of info.imports) {
      mark(resolveSpecifier(root, path, specifier, imports));
    }
  }
  const relativeOf = (path: string): string => toPosix(relative(root, path));
  for (const path of [...reachable].toSorted()) {
    const failure = parseFailures.get(path);
    if (failure !== undefined && isCodeFile(path)) {
      throw new Error(
        `the endpoint orphan check cannot parse "${relativeOf(path)}" (reachable from a registered endpoint module): ${failure.message}; fix the syntax error so the module can be checked for unregistered endpoint declarations`,
        { cause: failure },
      );
    }
  }
  const orphans: string[] = [];
  for (const path of files) {
    if (reachable.has(path)) {
      continue;
    }
    let source: string | undefined;
    try {
      source = readFileSync(path, "utf8");
    } catch {}
    if (source === undefined || !MENTIONS_DECLARATION.test(source)) {
      continue;
    }
    const info = infoOf(path);
    if (info === null) {
      const failure = parseFailures.get(path);
      throw new Error(
        `the endpoint orphan check cannot parse "${relativeOf(path)}" (mentions an endpoint declaration name): ${failure?.message ?? "parse failure"}; fix the syntax error so the module can be checked for unregistered endpoint declarations, or move the file under a skipped directory such as "test/"`,
        { cause: failure },
      );
    }
    if (info.declarations.length > 0) {
      orphans.push(`"${relativeOf(path)}" (${info.declarations.join(", ")})`);
    }
  }
  if (orphans.length > 0) {
    throw new Error(
      `endpoint declarations that endpoint discovery cannot reach are not registered: ${orphans.join(", ")}; endpoint discovery registers declarations by scanning ".ts" modules in "${config.endpointsDir}": move each declaration into "${config.endpointsDir}" as a ".ts" module, or import and re-export it from a module there`,
    );
  }
}
