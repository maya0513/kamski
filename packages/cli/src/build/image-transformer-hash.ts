import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { errorMessage } from "@kamski-js/core/internal";
import { isNode, type AstNode } from "./ast-node.ts";

const RESOLVE_EXTENSIONS: readonly string[] = [".ts", ".tsx", ".js", ".mjs", ".mts", ".json"];

const PARSE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".cjs",
  ".cts",
]);

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isFileSpecifier(specifier: string): boolean {
  return (
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier.startsWith("/") ||
    specifier.startsWith("file:") ||
    /^[a-zA-Z]:[\\/]/u.test(specifier)
  );
}

function cannotResolve(specifier: string, importerFile: string, cause?: unknown): Error {
  return new Error(
    `images.transformer cache key cannot resolve "${specifier}" imported from ${importerFile}: declare the import with a relative path to a file that exists, or remove the import`,
    { cause },
  );
}

function resolveBase(importerDir: string, specifier: string, importerFile: string): string {
  if (!specifier.startsWith("file:")) {
    return resolve(importerDir, specifier);
  }
  try {
    return fileURLToPath(specifier);
  } catch (error) {
    throw cannotResolve(specifier, importerFile, error);
  }
}

function resolveSpecifier(importerDir: string, specifier: string, importerFile: string): string {
  const base = resolveBase(importerDir, specifier, importerFile);
  const candidates = [
    base,
    ...RESOLVE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...RESOLVE_EXTENSIONS.map((extension) => join(base, `index${extension}`)),
  ];
  if (base.endsWith(".js")) {
    candidates.push(`${base.slice(0, -3)}.ts`);
  }
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      return realpathSync(candidate);
    }
  }
  throw cannotResolve(specifier, importerFile);
}

function literalSpecifier(node: AstNode): string {
  return (node.source as AstNode).value as string;
}

function collectSpecifiers(value: unknown, file: string, specifiers: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectSpecifiers(item, file, specifiers);
    }
    return;
  }
  if (!isNode(value)) {
    return;
  }
  switch (value.type) {
    case "ImportDeclaration":
    case "ExportAllDeclaration":
    case "TSImportType": {
      specifiers.push(literalSpecifier(value));
      break;
    }
    case "ExportNamedDeclaration": {
      if (value.source !== null) {
        specifiers.push(literalSpecifier(value));
      }
      break;
    }
    case "ImportExpression": {
      const source = value.source as AstNode;
      if (source.type !== "Literal" || typeof source.value !== "string") {
        throw new Error(
          `images.transformer cache key cannot follow the dynamic import in ${file}: declare dynamic imports in the transformer with a string literal specifier`,
        );
      }
      specifiers.push(source.value);
      break;
    }
    default: {
      break;
    }
  }
  for (const child of Object.values(value)) {
    collectSpecifiers(child, file, specifiers);
  }
}

type ParseModule = (code: string, filename: string) => AstNode;

function parseProgram(parse: ParseModule, code: string, file: string): AstNode {
  try {
    return parse(code, file);
  } catch (error) {
    throw new Error(`images.transformer cache key cannot parse ${file}: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

function parseSpecifiers(parse: ParseModule, code: string, file: string): string[] {
  const specifiers: string[] = [];
  collectSpecifiers(parseProgram(parse, code, file), file, specifiers);
  return specifiers;
}

interface HashState {
  bare: Set<string>;
  files: Map<string, string>;
}

async function visitFile(parse: ParseModule, file: string, state: HashState): Promise<void> {
  if (state.files.has(file)) {
    return;
  }
  const bytes = await readFile(file);
  state.files.set(file, createHash("sha256").update(bytes).digest("hex"));
  if (PARSE_EXTENSIONS.has(extname(file))) {
    for (const specifier of parseSpecifiers(parse, bytes.toString("utf8"), file)) {
      if (isFileSpecifier(specifier)) {
        await visitFile(parse, resolveSpecifier(dirname(file), specifier, file), state);
      } else {
        state.bare.add(specifier);
      }
    }
  }
}

export async function imageTransformerHash(transformerPath: string): Promise<string> {
  const entry = realpathSync(transformerPath);
  const baseDir = dirname(entry);
  const state: HashState = { bare: new Set(), files: new Map() },
    { parseModuleProgram } = await import("./parse-module.ts");
  await visitFile(parseModuleProgram, entry, state);
  const fileLines = [...state.files.entries()]
    .map(([file, hash]) => `${relative(baseDir, file).split(sep).join("/")}\0${hash}`)
    .toSorted();
  const bareLines = [...state.bare].toSorted().map((name) => `bare\0${name}`);
  return createHash("sha256")
    .update([...fileLines, ...bareLines].join("\n"))
    .digest("hex");
}
