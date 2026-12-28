import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { childNodes, isNode, type AstNode } from "./ast-node.ts";
import { parseModuleProgram } from "./parse-module.ts";
import { toPosix } from "./shared.ts";

const PARSE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cjs", ".cts"];
const RESOLVE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cjs", ".cts", ".json"];

function digest(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function resolveFile(candidate: string): Promise<string | null> {
  if (await isFile(candidate)) {
    return candidate;
  }
  if (candidate.endsWith(".js")) {
    const mapped = `${candidate.slice(0, -3)}.ts`;
    if (await isFile(mapped)) {
      return mapped;
    }
  }
  for (const extension of RESOLVE_EXTENSIONS) {
    if (await isFile(`${candidate}${extension}`)) {
      return `${candidate}${extension}`;
    }
  }
  for (const extension of RESOLVE_EXTENSIONS) {
    const index = join(candidate, `index${extension}`);
    if (await isFile(index)) {
      return index;
    }
  }
  return null;
}

function literalSpecifier(node: unknown): string | null {
  return isNode(node) && node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : null;
}

function specifiersOf(program: AstNode, file: string): string[] {
  const specifiers: string[] = [];
  const visit = (node: AstNode): void => {
    if (
      node.type === "ImportDeclaration" ||
      node.type === "ExportAllDeclaration" ||
      node.type === "ExportNamedDeclaration"
    ) {
      const specifier = literalSpecifier(node.source);
      if (specifier !== null) {
        specifiers.push(specifier);
      }
    }
    if (node.type === "ImportExpression") {
      const specifier = literalSpecifier(node.source);
      if (specifier === null) {
        throw new Error(
          `images.transformer module ${file} has a dynamic import without a string literal specifier: write the specifier as a string literal so the cache key can follow it`,
        );
      }
      specifiers.push(specifier);
    }
    if (node.type === "TSImportType") {
      const specifier = literalSpecifier(node.source);
      if (specifier !== null) {
        specifiers.push(specifier);
      }
    }
    for (const child of childNodes(node)) {
      visit(child);
    }
  };
  visit(program);
  return specifiers;
}

function isFileSpecifier(specifier: string): boolean {
  return (
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier.startsWith("/") ||
    specifier.startsWith("file:") ||
    /^[A-Za-z]:[\\/]/u.test(specifier)
  );
}

export async function imageTransformerHash(entry: string): Promise<string> {
  const entryDir = dirname(entry);
  const files = new Map<string, string>();
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (files.has(file)) {
      continue;
    }
    const content = await readFile(file);
    files.set(file, digest(content));
    if (!PARSE_EXTENSIONS.some((extension) => file.endsWith(extension))) {
      continue;
    }
    let program: AstNode | undefined;
    try {
      program = parseModuleProgram(content.toString("utf8"), file);
    } catch (error) {
      throw new Error(
        `images.transformer module ${toPosix(relative(entryDir, file))} cannot parse: fix the syntax error so the cache key can follow its imports`,
        { cause: error },
      );
    }
    for (const specifier of specifiersOf(program, toPosix(relative(entryDir, file)))) {
      if (!isFileSpecifier(specifier)) {
        bare.add(specifier);
        continue;
      }
      let candidate: string | undefined;
      try {
        candidate = specifier.startsWith("file:")
          ? fileURLToPath(specifier)
          : resolve(dirname(file), specifier);
      } catch (error) {
        throw new Error(
          `images.transformer module ${toPosix(relative(entryDir, file))} imports "${specifier}", which cannot be resolved for the cache key`,
          { cause: error },
        );
      }
      const resolved = await resolveFile(candidate);
      if (resolved === null) {
        throw new Error(
          `images.transformer module ${toPosix(relative(entryDir, file))} imports "${specifier}", which cannot be resolved for the cache key`,
        );
      }
      if (!files.has(resolved)) {
        queue.push(resolved);
      }
    }
  }
  const fileLines = [...files.entries()]
    .map(([file, hash]) => `${toPosix(relative(entryDir, file))}\0${hash}`)
    .toSorted();
  const bareLines = [...bare].toSorted().map((specifier) => `bare\0${specifier}`);
  return digest([...fileLines, ...bareLines].join("\n"));
}
