import { realpathSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, resolve } from "node:path";
import type { Plugin } from "vite";
import { assertClientModule } from "./client-module-check.ts";
import { comparisonPath } from "./shared.ts";

export { assertClientModule } from "./client-module-check.ts";

export interface ClientBoundaryOptions {
  allowedPaths?: readonly string[] | undefined;
  clientEnvKeys?: readonly string[] | undefined;
  envKeys?: readonly string[] | undefined;
  contentFile: string;
  markdownFile: string;
  endpointsAbsDir: string;
  frameworkPaths?: readonly string[] | undefined;
  pluginPaths?: readonly string[] | undefined;
  pluginSpecifiers?: readonly string[] | undefined;
  root: string;
  serverAbsDir: string;
  serverFile: string | null;
  serverOnlyPaths?: readonly string[] | undefined;
}

const SERVER_ONLY_PACKAGES = new Set([
  "@kamski-js/auth",
  "@kamski-js/backend",
  "@kamski-js/cli",
  "@kamski-js/content",
  "@kamski-js/images",
  "@kamski-js/stores",
]);

const SERVER_ONLY_SUBPATHS: Readonly<Record<string, readonly string[]>> = {
  "@kamski-js/core": ["internal", "node"],
  "@kamski-js/frontend": ["cloudflare", "internal", "node", "testing"],
  "@kamski-js/i18n": ["internal"],
  "@kamski-js/validation": ["internal"],
};

const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/u, "")));

function isServerOnlySpecifier(specifier: string): boolean {
  for (const pkg of SERVER_ONLY_PACKAGES) {
    if (specifier === pkg || specifier.startsWith(`${pkg}/`)) {
      return true;
    }
  }
  for (const [pkg, subpaths] of Object.entries(SERVER_ONLY_SUBPATHS)) {
    for (const subpath of subpaths) {
      if (specifier === `${pkg}/${subpath}` || specifier.startsWith(`${pkg}/${subpath}/`)) {
        return true;
      }
    }
  }
  return false;
}

function fail(source: string, importer: string, reason: string): never {
  throw new Error(
    `the browser bundle must not import "${source}": ${reason} (imported from ${importer}); use the generated client "#kamski/client" for server data`,
  );
}

function stripExtension(path: string): string {
  return path.replace(/\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/u, "");
}

function samePathOrExtensionless(resolved: string, target: string): boolean {
  return resolved === target || stripExtension(resolved) === stripExtension(target);
}

function underOrEqual(path: string, dir: string): boolean {
  const normalizedDir = dir.replace(/\/+$/u, "");
  return path === normalizedDir || path.startsWith(`${normalizedDir}/`);
}

function generatedReason(
  options: ClientBoundaryOptions,
  resolved: string,
  importer: string,
): string | null {
  const generatedDir = `${comparisonPath(options.root)}/.kamski`;
  if (!underOrEqual(resolved, generatedDir)) {
    return null;
  }
  const relative = resolved === generatedDir ? "" : resolved.slice(generatedDir.length + 1);
  const name = stripExtension(relative);
  if (name === "content") {
    return "the generated content module embeds every collection entry: pass entries to islands through page props instead";
  }
  if (name === "client" || name === "env" || name === "i18n" || name === "images") {
    if (underOrEqual(comparisonPath(importer), generatedDir)) {
      return null;
    }
    return `use "#kamski/${name}" instead of a relative path to the generated module`;
  }
  return `generated module ".kamski/${relative}" is not a browser module`;
}

function frameworkPathReason(resolved: string): string | null {
  const match =
    /\/node_modules\/(@kamski-js\/[a-z-]+)\/(?:src|dist)\/(.+)$/u.exec(resolved) ??
    /\/node_modules\/(@kamski-js\/[a-z-]+)\/(.+)$/u.exec(resolved);
  if (match === null) {
    return null;
  }
  const pkg = match[1] as string;
  const rest = stripExtension(match[2] as string);
  if (SERVER_ONLY_PACKAGES.has(pkg)) {
    return "the resolved path is a server-only entry point";
  }
  if (
    pkg === "@kamski-js/frontend" &&
    (rest.startsWith("server/") || rest.startsWith("internal"))
  ) {
    return "the resolved path is a framework server entry point and is server-only";
  }
  const subpaths = SERVER_ONLY_SUBPATHS[pkg] ?? [];
  for (const subpath of subpaths) {
    if (rest === subpath || rest.startsWith(`${subpath}/`)) {
      return "the resolved path is a server-only entry point";
    }
  }
  return null;
}

export function assertClientImport(args: {
  importer: string | undefined;
  options: ClientBoundaryOptions;
  source: string;
}): void {
  const { importer, options, source } = args;
  if (importer === undefined) {
    return;
  }
  if (
    (options.frameworkPaths ?? []).some((path) =>
      underOrEqual(comparisonPath(importer), comparisonPath(path)),
    )
  ) {
    return;
  }
  const [clean = source, query = ""] = source.split("?", 2);
  const basename = clean.split(/[\\/]/u).at(-1) as string;
  if (
    basename === ".env" ||
    basename.startsWith(".env.") ||
    basename === ".dev.vars" ||
    basename.startsWith(".dev.vars.")
  ) {
    fail(source, importer, "environment files stay on the server");
  }
  const queryKeys = new Set(query.split("&").map((part) => part.split("=")[0]));
  if (
    (queryKeys.has("raw") || queryKeys.has("url") || queryKeys.has("inline")) &&
    /\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs|json)$/u.test(clean)
  ) {
    fail(
      source,
      importer,
      "raw, url, and inline imports embed the file contents in the browser bundle",
    );
  }
  if (clean.startsWith("#kamski/")) {
    const name = clean.slice("#kamski/".length);
    if (name === "client" || name === "env" || name === "i18n" || name === "images") {
      return;
    }
    if (name === "content") {
      fail(
        source,
        importer,
        "the generated content module embeds every collection entry: pass entries to islands through page props instead",
      );
    }
    fail(source, importer, `generated module "${clean}" is not a browser module`);
  }
  if ((options.pluginSpecifiers ?? []).includes(clean)) {
    fail(
      source,
      importer,
      `plugin module "${clean}" is declared for the build or the server and runs outside the browser`,
    );
  }
  const builtinName = clean.replace(/^node:/u, "").split("/")[0] as string;
  if (clean.startsWith("node:") || BUILTINS.has(builtinName)) {
    fail(source, importer, `"${clean}" is a Node.js builtin and runs on the server only`);
  }
  if (isServerOnlySpecifier(clean)) {
    fail(source, importer, `"${clean}" is a server-only entry point`);
  }
  if (/\.workers\.(?:ts|tsx|js|jsx|mts|mjs)$/u.test(clean)) {
    fail(source, importer, "Workers variant modules run on the server only");
  }
  const isPath =
    clean.startsWith(".") ||
    clean.startsWith("/") ||
    clean.startsWith("\\") ||
    /^[A-Za-z]:[\\/]/u.test(clean);
  const resolved = isPath
    ? comparisonPath(
        clean.startsWith("/@fs/")
          ? clean.slice("/@fs".length)
          : clean.startsWith("/") || clean.startsWith("\\") || /^[A-Za-z]:[\\/]/u.test(clean)
            ? clean
            : resolve(dirname(importer), clean),
      )
    : clean;
  if (isPath) {
    const generated = generatedReason(options, resolved, importer);
    if (generated !== null) {
      fail(source, importer, generated);
    }
    if (underOrEqual(resolved, comparisonPath(options.endpointsAbsDir))) {
      fail(source, importer, "endpoint declarations run on the server");
    }
    for (const pluginPath of options.pluginPaths ?? []) {
      if (samePathOrExtensionless(resolved, comparisonPath(pluginPath))) {
        fail(source, importer, "the declared plugin module runs at build time or on the server");
      }
    }
    if (
      options.serverFile !== null &&
      samePathOrExtensionless(resolved, comparisonPath(options.serverFile))
    ) {
      fail(source, importer, "the server declaration file runs on the server");
    }
    const contentBase = stripExtension(options.contentFile.split(/[\\/]/u).at(-1) as string);
    if (stripExtension(basename) === contentBase) {
      fail(source, importer, "the content declaration file runs at build time");
    }
    const markdownBase = stripExtension(options.markdownFile.split(/[\\/]/u).at(-1) as string);
    if (stripExtension(basename) === markdownBase) {
      fail(source, importer, "the markdown directive declaration file runs on the server");
    }
    if (stripExtension(basename) === "kamski.config") {
      fail(source, importer, "the config declaration file runs at build time");
    }
    if (underOrEqual(resolved, comparisonPath(options.serverAbsDir))) {
      const dirName = comparisonPath(options.serverAbsDir).split("/").at(-1) as string;
      fail(source, importer, `server-only modules (the "${dirName}/" directory) run on the server`);
    }
    const allowed = (options.allowedPaths ?? []).some((path) =>
      samePathOrExtensionless(resolved, comparisonPath(path)),
    );
    if (!allowed) {
      for (const serverOnlyPath of options.serverOnlyPaths ?? []) {
        if (underOrEqual(resolved, comparisonPath(serverOnlyPath))) {
          fail(source, importer, "the resolved path is a server-only entry point");
        }
      }
      const framework = frameworkPathReason(resolved);
      if (framework !== null) {
        fail(source, importer, framework);
      }
    }
  }
  if (
    /\.server(?:\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs))?$/u.test(clean) ||
    stripExtension(basename) === "kamski.server"
  ) {
    fail(source, importer, "server-only modules (.server files) run on the server");
  }
  if (!isPath && frameworkPathReason(`/${clean}`) !== null) {
    fail(source, importer, "the resolved path is a server-only entry point");
  }
}

function aliasSpecifier(find: string | RegExp): string {
  if (typeof find === "string") {
    return find;
  }
  return find.source
    .replace(/^\^/u, "")
    .replace(/\$$/u, "")
    .replaceAll(String.raw`\/`, "/");
}

function packageRootOf(replacement: string): { layout: "dist" | "plain" | "src"; root: string } {
  const normalized = replacement
    .split("\\")
    .join("/")
    .replace(/^[A-Za-z]:/u, "");
  const match = /^(.*)\/(src|dist)\//u.exec(normalized);
  if (match !== null) {
    return { layout: match[2] as "dist" | "src", root: match[1] as string };
  }
  const slash = normalized.lastIndexOf("/");
  return { layout: "plain", root: slash <= 0 ? normalized : normalized.slice(0, slash) };
}

export function clientBoundaryOptions(
  options: ClientBoundaryOptions,
  alias: readonly { find: RegExp | string; replacement: string }[],
): ClientBoundaryOptions {
  const frameworkPaths: string[] = [];
  const serverOnlyPaths: string[] = [];
  for (const entry of alias) {
    const specifier = aliasSpecifier(entry.find);
    if (!specifier.startsWith("@kamski-js/")) {
      continue;
    }
    const { layout, root } = packageRootOf(entry.replacement);
    const normalizedReplacement = entry.replacement.split("\\").join("/");
    const pkgShort = specifier.split("/")[1] as string;
    if (
      normalizedReplacement.includes("/@kamski-js/") ||
      normalizedReplacement.includes("/packages/") ||
      (root !== "" && root.split("/").at(-1) === pkgShort && layout !== "plain")
    ) {
      if (!frameworkPaths.includes(root)) {
        frameworkPaths.push(root);
      }
      try {
        const drive = /^[A-Za-z]:/u.exec(entry.replacement)?.[0] ?? "";
        const real = comparisonPath(realpathSync(`${drive}${root}`));
        if (!frameworkPaths.includes(real)) {
          frameworkPaths.push(real);
        }
      } catch {}
    }
    if (!isServerOnlySpecifier(specifier)) {
      continue;
    }
    const pkg = specifier.split("/").slice(0, 2).join("/");
    const subpath = specifier.slice(pkg.length + 1);
    const replacementDir = entry.replacement
      .split("\\")
      .join("/")
      .replace(/^[A-Za-z]:/u, "")
      .replace(/\/[^/]+$/u, "");
    const dirs =
      layout === "plain"
        ? [root]
        : SERVER_ONLY_PACKAGES.has(pkg)
          ? root === ""
            ? [replacementDir, replacementDir.replace(/^\/src\//u, "/dist/")]
            : [`${root}/src`, `${root}/dist`]
          : subpath === "internal"
            ? [
                `${root}/src/internal`,
                `${root}/dist/internal`,
                `${root}/src/internal.ts`,
                `${root}/dist/internal.js`,
              ]
            : subpath === "node" && pkg === "@kamski-js/frontend"
              ? [`${root}/src/server`, `${root}/dist/server`]
              : subpath === "cloudflare"
                ? [`${root}/src/server`, `${root}/dist/server`]
                : [
                    `${root}/src/${subpath}`,
                    `${root}/dist/${subpath}`,
                    `${root}/src/${subpath}.ts`,
                    `${root}/dist/${subpath}.js`,
                  ];
    for (const dir of dirs) {
      if (!serverOnlyPaths.includes(dir)) {
        serverOnlyPaths.push(dir);
      }
    }
  }
  return {
    ...options,
    frameworkPaths,
    serverOnlyPaths: [...(options.serverOnlyPaths ?? []), ...serverOnlyPaths],
  };
}

export function clientBoundaryPlugin(options: ClientBoundaryOptions): Plugin {
  return {
    enforce: "pre",
    name: "kamski-client-boundary",
    resolveId(source: string, importer: string | undefined): string | null {
      assertClientImport({ importer, options, source });
      return null;
    },
    async transform(code: string, id: string): Promise<null> {
      await assertClientModule({
        clientEnvKeys: options.clientEnvKeys,
        code,
        envKeys: options.envKeys,
        frameworkPaths: options.frameworkPaths,
        id,
      });
      return null;
    },
  };
}
