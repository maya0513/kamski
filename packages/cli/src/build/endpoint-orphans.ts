import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { errorMessage, isRecord } from "@kamski-js/core/internal";
import type { KamskiConfig } from "@kamski-js/frontend/internal/build";
import { isNode, type AstNode } from "./ast-node.ts";
import { isSkippedScanDirectory, scanFilesSkipping } from "./build-helpers.ts";
import { lazy } from "./lazy.ts";
import { posixPath } from "./posix-path.ts";

const DECLARATIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["@kamski-js/backend", ["defineEndpoint"]],
  [
    "@kamski-js/auth",
    [
      "defineLoginEndpoint",
      "defineLogoutEndpoint",
      "defineOAuthEndpoints",
      "definePasskeyEndpoints",
      "definePasswordResetConfirmEndpoint",
      "definePasswordResetRequestEndpoint",
    ],
  ],
]);

const DECLARATION_NAMES: readonly string[] = [...DECLARATIONS.values()].flat();
const CODE_FILE = /\.(?:ts|tsx|js|jsx|mts|mjs|cts|cjs)$/u;
const TEST_FILE = /\.(?:test|spec|test-helpers|test-contract)\.[^.]+$/u;
const RESOLVE_EXTENSIONS: readonly string[] = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".mjs",
  ".cts",
  ".cjs",
  ".json",
];
const SKIPPED_DIR_NAMES: ReadonlySet<string> = new Set(["dist", "public", "test", "tests"]);

interface ModuleInfo {
  bindings: Map<string, string>;
  namespaces: Map<string, string>;
  specifiers: string[];
  identifierCalls: Set<string>;
  memberCalls: { object: string; property: string }[];
}

function child(node: AstNode, key: string): AstNode {
  return node[key] as AstNode;
}

function identifierName(node: AstNode): string | null {
  return node.type === "Identifier" ? (node.name as string) : null;
}

function literalText(node: AstNode): string | null {
  return node.type === "StringLiteral" && typeof node.value === "string" ? node.value : null;
}

function memberName(node: AstNode): string | null {
  const property = child(node, "property");
  return node.computed === true ? literalText(property) : identifierName(property);
}

function emptyInfo(): ModuleInfo {
  return {
    bindings: new Map(),
    identifierCalls: new Set(),
    memberCalls: [],
    namespaces: new Map(),
    specifiers: [],
  };
}

function collectImport(node: AstNode, info: ModuleInfo): void {
  const source = literalText(child(node, "source"))!;
  info.specifiers.push(source);
  const declarations = DECLARATIONS.get(source);
  if (declarations === undefined) {
    return;
  }
  for (const specifier of node.specifiers as AstNode[]) {
    const local = identifierName(child(specifier, "local"))!;
    if (specifier.type === "ImportNamespaceSpecifier") {
      info.namespaces.set(local, source);
    } else if (specifier.type === "ImportSpecifier") {
      const imported = child(specifier, "imported"),
        name = identifierName(imported) ?? literalText(imported);
      if (name !== null && declarations.includes(name)) {
        info.bindings.set(local, name);
      }
    }
  }
}

function collectNode(node: AstNode, info: ModuleInfo): void {
  switch (node.type) {
    case "ImportDeclaration": {
      collectImport(node, info);
      return;
    }
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration": {
      const { source } = node;
      if (isNode(source)) {
        info.specifiers.push(literalText(source)!);
      }
      return;
    }
    case "ImportExpression": {
      const source = literalText(child(node, "source"));
      if (source !== null) {
        info.specifiers.push(source);
      }
      return;
    }
    case "CallExpression":
    case "OptionalCallExpression": {
      const callee = child(node, "callee"),
        name = identifierName(callee);
      if (name !== null) {
        info.identifierCalls.add(name);
      } else if (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") {
        const object = identifierName(child(callee, "object")),
          property = memberName(callee);
        if (object !== null && property !== null) {
          info.memberCalls.push({ object, property });
        }
      }
      break;
    }
    default: {
      break;
    }
  }
}

function walkValue(value: unknown, info: ModuleInfo): void {
  if (isNode(value)) {
    walk(value, info);
  } else if (Array.isArray(value)) {
    for (const element of value) {
      walkValue(element, info);
    }
  }
}

function walk(node: AstNode, info: ModuleInfo): void {
  collectNode(node, info);
  for (const key in node) {
    if (key !== "loc" && key !== "start" && key !== "end") {
      walkValue(node[key], info);
    }
  }
}

type Parse = (code: string, options: Record<string, unknown>) => { program: AstNode };

const loadParse = lazy(async (): Promise<Parse> => {
  const parser = await import("@babel/parser");
  return parser.parse as unknown as Parse;
});

const JSX_FILE = /\.(?:tsx|jsx)$/u;
const JSX_PLUGINS: readonly unknown[] = [
  "typescript",
  "jsx",
  ["decorators", { version: "2023-11" }],
];
const TS_PLUGINS: readonly unknown[] = ["typescript", ["decorators", { version: "2023-11" }]];

async function parseModule(file: string, source: string, reason: string): Promise<ModuleInfo> {
  const parse = await loadParse(),
    pluginSets = JSX_FILE.test(file) ? [JSX_PLUGINS, TS_PLUGINS] : [TS_PLUGINS, JSX_PLUGINS];
  let failure: unknown = null;
  for (const plugins of pluginSets) {
    try {
      const parsed = parse(source, { plugins, sourceType: "module" }),
        info = emptyInfo();
      walk(parsed.program, info);
      return info;
    } catch (error) {
      failure ??= error;
    }
  }
  throw new Error(
    `kamski build: the endpoint orphan check cannot parse "${file}" (${reason}): ${errorMessage(failure)}; fix the syntax error so the module can be checked for unregistered endpoint declarations, or move the file under a skipped directory such as "test/" if it is a fixture or template that is not meant to be built`,
    { cause: failure },
  );
}

function declarationsCalled(info: ModuleInfo): string[] {
  const called = new Set<string>();
  for (const local of info.identifierCalls) {
    const name = info.bindings.get(local);
    if (name !== undefined) {
      called.add(name);
    }
  }
  for (const call of info.memberCalls) {
    const source = info.namespaces.get(call.object);
    if (source !== undefined && DECLARATIONS.get(source)!.includes(call.property)) {
      called.add(call.property);
    }
  }
  return [...called].toSorted();
}

async function packageImports(root: string): Promise<Map<string, string>> {
  const file = join(root, "package.json");
  if (!existsSync(file)) {
    return new Map();
  }
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    const imports = isRecord(parsed) ? parsed.imports : undefined;
    if (!isRecord(imports)) {
      return new Map();
    }
    return new Map(
      Object.entries(imports).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return new Map();
  }
}

function importsTarget(specifier: string, imports: ReadonlyMap<string, string>): string | null {
  for (const [key, target] of imports) {
    const star = key.indexOf("*");
    if (star === -1) {
      if (key === specifier && target.startsWith("./")) {
        return target.slice(2);
      }
    } else {
      const prefix = key.slice(0, star),
        suffix = key.slice(star + 1);
      if (
        specifier.startsWith(prefix) &&
        specifier.endsWith(suffix) &&
        target.startsWith("./") &&
        target.includes("*")
      ) {
        return target
          .slice(2)
          .replace("*", specifier.slice(prefix.length, -suffix.length || undefined));
      }
    }
  }
  return null;
}

function resolveBase(base: string, files: ReadonlySet<string>): string | null {
  const candidates = [
    base,
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
  ];
  if (/\.(?:js|jsx|mjs|cjs)$/u.test(base)) {
    candidates.push(
      base.replace(/\.js$/u, ".ts"),
      base.replace(/\.jsx$/u, ".tsx"),
      base.replace(/\.mjs$/u, ".mts"),
      base.replace(/\.cjs$/u, ".cts"),
    );
  }
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

function resolveSpecifier(args: {
  from: string;
  specifier: string;
  files: ReadonlySet<string>;
  imports: ReadonlyMap<string, string>;
}): string | null {
  if (args.specifier.startsWith("./") || args.specifier.startsWith("../")) {
    const base = posix.normalize(posix.join(posix.dirname(args.from), args.specifier));
    return resolveBase(base, args.files);
  }
  if (args.specifier.startsWith("#")) {
    const target = importsTarget(args.specifier, args.imports);
    return target === null ? null : resolveBase(posix.normalize(target), args.files);
  }
  return null;
}

function variantCounterpart(file: string): string | null {
  if (/\.workers\.(?:ts|tsx)$/u.test(file)) {
    return file.replace(/\.workers\.(?<ext>ts|tsx)$/u, ".$<ext>");
  }
  if (/\.(?:ts|tsx)$/u.test(file)) {
    return file.replace(/\.(?<ext>ts|tsx)$/u, ".workers.$<ext>");
  }
  return null;
}

export async function assertNoOrphanEndpointDeclarations(args: {
  root: string;
  config: KamskiConfig;
  endpointsFiles: readonly string[];
}): Promise<void> {
  const { root, config } = args,
    endpointsDir = posixPath(config.endpointsDir),
    registered = new Set(
      args.endpointsFiles.map((file) => posix.join(endpointsDir, posixPath(file))),
    ),
    scanned = await scanFilesSkipping(root, (relDir) => {
      const name = relDir.slice(relDir.lastIndexOf("/") + 1);
      return SKIPPED_DIR_NAMES.has(name) || isSkippedScanDirectory(relDir, config);
    }),
    files = new Set(scanned),
    imports = await packageImports(root),
    sources = new Map<string, Promise<string>>();
  const sourceOf = async (file: string): Promise<string> => {
    let pending = sources.get(file);
    if (pending === undefined) {
      pending = readFile(join(root, file), "utf8");
      sources.set(file, pending);
    }
    return pending;
  };
  const infoOf = async (file: string): Promise<ModuleInfo | null> =>
    CODE_FILE.test(file)
      ? parseModule(file, await sourceOf(file), "reachable from a registered endpoint module")
      : null;
  const reachable = new Set<string>(registered);
  let frontier = [...registered];
  while (frontier.length > 0) {
    const found = await Promise.all(
      frontier.map(async (file) => {
        const info = await infoOf(file);
        return (info?.specifiers ?? []).flatMap((specifier) => {
          const resolved = resolveSpecifier({ files, from: file, imports, specifier });
          return resolved === null ? [] : [resolved];
        });
      }),
    );
    const next: string[] = [];
    for (const file of found.flat()) {
      for (const candidate of [file, variantCounterpart(file)]) {
        if (candidate !== null && files.has(candidate) && !reachable.has(candidate)) {
          reachable.add(candidate);
          next.push(candidate);
        }
      }
    }
    frontier = next;
  }
  const candidates = scanned.filter(
    (file) => CODE_FILE.test(file) && !TEST_FILE.test(file) && !reachable.has(file),
  );
  const checked = await Promise.all(
    candidates.map(async (file) => {
      const source = await sourceOf(file);
      if (!DECLARATION_NAMES.some((name) => source.includes(name))) {
        return null;
      }
      const info = await parseModule(file, source, "mentions an endpoint declaration name"),
        called = declarationsCalled(info);
      return called.length === 0 ? null : { called, file };
    }),
  );
  const orphans = checked.filter((entry) => entry !== null);
  if (orphans.length > 0) {
    const list = orphans
      .map((orphan) => `"${orphan.file}" (${orphan.called.join(", ")})`)
      .join(", ");
    throw new Error(
      `kamski build: endpoint declarations that endpoint discovery cannot reach are not registered: ${list}; endpoints are discovered by scanning ".ts" modules in "${endpointsDir}", so move each declaration into "${endpointsDir}" as a ".ts" module, or import and re-export it from a module there`,
    );
  }
}
