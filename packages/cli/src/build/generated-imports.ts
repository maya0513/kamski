import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";
import { comparisonPath, isRecord } from "./shared.ts";

export const GENERATED_MODULES = [
  "client",
  "content",
  "env",
  "i18n",
  "images",
  "page-cache",
  "testing",
] as const;

const DECLARATION = '"#kamski/*": "./.kamski/*.ts"';

export function assertGeneratedImportsDeclared(root: string): void {
  const packageFile = join(root, "package.json");
  let source: string | undefined;
  try {
    source = readFileSync(packageFile, "utf8");
  } catch {
    throw new Error(
      `package.json is missing in ${root}: add an imports field declaring ${DECLARATION} so generated modules resolve`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source) as unknown;
  } catch {
    throw new Error(
      `package.json in ${root} is not valid JSON: fix it and declare ${DECLARATION} in its imports field`,
    );
  }
  const imports = isRecord(parsed) ? parsed.imports : undefined;
  if (!isRecord(imports) || imports["#kamski/*"] !== "./.kamski/*.ts") {
    throw new Error(
      `package.json must declare ${DECLARATION} in its imports field so generated modules resolve by their #kamski names`,
    );
  }
}

function generatedRelative(root: string, importer: string, source: string): string | null {
  const clean = source.split("?")[0] as string;
  let resolved: string | undefined;
  if (clean.startsWith("/@fs/")) {
    resolved = comparisonPath(`/${clean.slice("/@fs/".length)}`);
  } else if (clean.startsWith("/") || clean.startsWith("\\") || /^[A-Za-z]:[\\/]/u.test(clean)) {
    resolved = comparisonPath(clean);
  } else if (clean.startsWith(".")) {
    resolved = comparisonPath(resolve(dirname(importer), clean));
  } else {
    return null;
  }
  const generatedDir = `${comparisonPath(root)}/.kamski`;
  if (resolved === generatedDir) {
    return "";
  }
  if (resolved.startsWith(`${generatedDir}/`)) {
    return resolved.slice(generatedDir.length + 1);
  }
  return null;
}

export function assertGeneratedImportName(args: {
  checkAbsolutePaths?: boolean | undefined;
  importer: string | undefined;
  root: string;
  source: string;
}): void {
  const { importer, root, source } = args;
  if (importer === undefined) {
    return;
  }
  const clean = source.split("?")[0] as string;
  if (clean.startsWith("#kamski/")) {
    const name = clean.slice("#kamski/".length);
    if (!(GENERATED_MODULES as readonly string[]).includes(name)) {
      throw new Error(
        `"${source}" is not a generated module: the generated modules are ${GENERATED_MODULES.map((module) => `#kamski/${module}`).join(", ")}`,
      );
    }
  }
  if (
    args.checkAbsolutePaths === false &&
    (clean.startsWith("/") || clean.startsWith("\\") || /^[A-Za-z]:[\\/]/u.test(clean))
  ) {
    return;
  }
  const relative = generatedRelative(root, importer, source);
  if (relative === null) {
    return;
  }
  const importerRelative = generatedRelative(root, join(root, "x.ts"), comparisonPath(importer));
  if (importerRelative !== null) {
    return;
  }
  const name = relative.replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "");
  if ((GENERATED_MODULES as readonly string[]).includes(name)) {
    throw new Error(
      `use "#kamski/${name}" instead of "${source}": generated modules are imported by their #kamski names`,
    );
  }
  throw new Error(
    `"${source}" reaches into the framework-owned generated directory: import generated modules by their #kamski names (${GENERATED_MODULES.map((module) => `#kamski/${module}`).join(", ")})`,
  );
}

export function generatedImportsPlugin(root: string, checkAbsolutePaths = true): Plugin {
  return {
    name: "kamski-generated-imports",
    resolveId(source: string, importer: string | undefined): string | null {
      assertGeneratedImportName({ checkAbsolutePaths, importer, root, source });
      return null;
    },
  };
}
