import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Plugin } from "vite";
import { isRecord } from "@kamski-js/core/internal";
import { posixPath } from "./posix-path.ts";

export const GENERATED_MODULE_NAMES: readonly string[] = [
  "client",
  "content",
  "i18n",
  "images",
  "page-cache",
];

const DECLARATION = '"imports": { "#kamski/*": "./.kamski/*.ts" }';

export function assertGeneratedImportsDeclared(root: string): void {
  const packageFile = join(root, "package.json");
  if (!existsSync(packageFile)) {
    throw new Error(
      `kamski: package.json is missing at ${root}: declare ${DECLARATION} in the app package.json so generated modules import as #kamski/client, #kamski/content, #kamski/i18n, #kamski/images, and #kamski/page-cache`,
    );
  }
  const parsed = parsePackageJson(packageFile);
  const imports = isRecord(parsed) ? parsed.imports : undefined,
    target = isRecord(imports) ? imports["#kamski/*"] : undefined;
  if (target !== "./.kamski/*.ts") {
    throw new Error(
      `kamski: package.json must declare ${DECLARATION} so generated modules import as #kamski/client, #kamski/content, #kamski/i18n, #kamski/images, and #kamski/page-cache`,
    );
  }
}

function parsePackageJson(packageFile: string): unknown {
  try {
    return JSON.parse(readFileSync(packageFile, "utf8")) as unknown;
  } catch (error) {
    throw new Error(
      `kamski: package.json at ${packageFile} is not valid JSON: fix the JSON syntax in that file`,
      {
        cause: error,
      },
    );
  }
}

function bareSpecifier(source: string): string {
  const queryAt = source.indexOf("?");
  return queryAt === -1 ? source : source.slice(0, queryAt);
}

function generatedName(resolved: string, generatedDir: string): string | null {
  if (resolved !== generatedDir && !resolved.startsWith(`${generatedDir}${sep}`)) {
    return null;
  }
  return posixPath(relative(generatedDir, resolved));
}

function moduleStem(name: string): string {
  return name.replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "");
}

export function assertGeneratedImportName(args: {
  root: string;
  source: string;
  importer: string | undefined;
  checkAbsolutePaths?: boolean | undefined;
}): void {
  if (args.importer === undefined) {
    return;
  }
  const bare = bareSpecifier(args.source),
    importer = bareSpecifier(args.importer),
    generatedDir = join(resolve(args.root), ".kamski");
  if (bare.startsWith("#kamski/")) {
    const name = bare.slice("#kamski/".length);
    if (!GENERATED_MODULE_NAMES.includes(name)) {
      throw new Error(
        `kamski build: "${args.source}" is not a generated module: generated modules import as ${GENERATED_MODULE_NAMES.map((known) => `#kamski/${known}`).join(", ")} (imported from ${importer})`,
      );
    }
    return;
  }
  const path = bare.startsWith("/@fs/") ? bare.slice("/@fs".length) : bare;
  if (!path.startsWith(".") && !isAbsolute(path)) {
    return;
  }
  if (isAbsolute(path) && args.checkAbsolutePaths === false) {
    return;
  }
  if (generatedName(resolve(importer), generatedDir) !== null) {
    return;
  }
  const name = generatedName(resolve(dirname(importer), path), generatedDir);
  if (name === null) {
    return;
  }
  const stem = moduleStem(name);
  if (GENERATED_MODULE_NAMES.includes(stem)) {
    throw new Error(
      `kamski build: generated modules import by name: use "#kamski/${stem}" instead of "${args.source}" (imported from ${importer})`,
    );
  }
  throw new Error(
    `kamski build: generated module ".kamski/${name}" is framework-owned and has no app import name (imported from ${importer})`,
  );
}

export function generatedImportsPlugin(root: string, checkAbsolutePaths = true): Plugin {
  return {
    enforce: "pre",
    name: "kamski-generated-imports",
    resolveId(source: string, importer: string | undefined): null {
      assertGeneratedImportName({ checkAbsolutePaths, importer, root, source });
      return null;
    },
  };
}
