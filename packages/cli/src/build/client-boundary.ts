import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { Plugin } from "vite";
import type { FrameworkAlias } from "./framework-paths.ts";

const NODE_BUILTINS: ReadonlySet<string> = new Set([
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "stream",
  "string_decoder",
  "sys",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
]);

const FORBIDDEN_SPECIFIERS: readonly RegExp[] = [
  /^@kamski-js\/backend(?:\/.*)?$/u,
  /^@kamski-js\/core\/(?:node|sqlite)(?:\/.*)?$/u,
  /^@kamski-js\/frontend\/(?:node|sqlite|cloudflare|internal(?:\/(?!content$).*)?)$/u,
];

export interface ClientBoundaryOptions {
  root: string;
  endpointsAbsDir: string;
  serverFile: string | null;
  contentFile: string;
  serverOnlyPaths?: readonly string[] | undefined;
  allowedPaths?: readonly string[] | undefined;
}

function stem(path: string): string {
  return path.replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "");
}

function variantPaths(path: string): string[] {
  const parts = path.split(sep),
    index = Math.max(parts.lastIndexOf("src"), parts.lastIndexOf("dist"));
  if (index === -1) {
    return [path];
  }
  const variant = [...parts];
  variant[index] = parts[index] === "src" ? "dist" : "src";
  return [path, variant.join(sep)];
}

function aliasReplacement(alias: readonly FrameworkAlias[], specifier: string): string | null {
  const entry = alias.find((candidate) =>
    typeof candidate.find === "string"
      ? candidate.find === specifier
      : candidate.find.test(specifier),
  );
  return entry?.replacement ?? null;
}

export function clientBoundaryOptions(
  options: ClientBoundaryOptions,
  alias: readonly FrameworkAlias[],
): ClientBoundaryOptions {
  const serverOnlyPaths: string[] = [],
    allowedPaths: string[] = [],
    backend = aliasReplacement(alias, "@kamski-js/backend"),
    frontendNode = aliasReplacement(alias, "@kamski-js/frontend/node"),
    frontendSqlite = aliasReplacement(alias, "@kamski-js/frontend/sqlite"),
    frontendInternal = aliasReplacement(alias, "@kamski-js/frontend/internal"),
    coreNode = aliasReplacement(alias, "@kamski-js/core/node"),
    coreSqlite = aliasReplacement(alias, "@kamski-js/core/sqlite"),
    internalContent = aliasReplacement(alias, "@kamski-js/frontend/internal/content");
  if (backend !== null) {
    serverOnlyPaths.push(...variantPaths(dirname(backend)));
  }
  if (frontendNode !== null) {
    serverOnlyPaths.push(...variantPaths(dirname(frontendNode)));
  }
  if (frontendSqlite !== null) {
    serverOnlyPaths.push(...variantPaths(dirname(frontendSqlite)));
  }
  if (frontendInternal !== null) {
    const internalDir = join(dirname(frontendInternal), "internal");
    serverOnlyPaths.push(...variantPaths(frontendInternal), ...variantPaths(internalDir));
  }
  if (coreNode !== null) {
    serverOnlyPaths.push(...variantPaths(coreNode));
  }
  if (coreSqlite !== null) {
    serverOnlyPaths.push(...variantPaths(coreSqlite));
  }
  if (internalContent !== null) {
    allowedPaths.push(...variantPaths(internalContent));
  }
  return { ...options, allowedPaths, serverOnlyPaths };
}

function isInside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`);
}

function resolveImportPath(bare: string, importer: string): string | null {
  if (bare.startsWith(".") || isAbsolute(bare)) {
    return resolve(join(importer, ".."), bare);
  }
  return null;
}

const ENV_FILE = /^\.(?:env|dev\.vars)(?:\..*)?$/u;
const CODE_FILE = /\.(?:ts|tsx|js|jsx|mts|mjs|cts|cjs|json)$/u;
const EMBEDDING_QUERY = /(?:^|&)(?:raw|url|inline)(?:&|=|$)/u;

function resolvedServerOnlyReason(resolved: string, options: ClientBoundaryOptions): string | null {
  if ((options.allowedPaths ?? []).some((allowed) => stem(allowed) === stem(resolved))) {
    return null;
  }
  if (
    (options.serverOnlyPaths ?? []).some(
      (serverOnly) => isInside(resolved, serverOnly) || stem(serverOnly) === stem(resolved),
    )
  ) {
    return "the resolved path is a server-only entry point";
  }
  const normalized = resolved.split(sep).join("/");
  if (normalized.includes("/@kamski-js/backend/")) {
    return "the resolved path is a server-only entry point";
  }
  if (/\/@kamski-js\/frontend\/(?:src|dist)\/server\//u.test(normalized)) {
    return "the framework server entry is not a browser module";
  }
  if (
    /\/@kamski-js\/(?:core|frontend)\/(?:src|dist)\/sqlite\//u.test(normalized) ||
    /\/@kamski-js\/core\/(?:src|dist)\/(?:node|sqlite)\./u.test(normalized) ||
    /\/@kamski-js\/frontend\/(?:src|dist)\/internal\./u.test(normalized)
  ) {
    return "the resolved path is a server-only entry point";
  }
  if (
    /\/@kamski-js\/frontend\/(?:src|dist)\/internal\//u.test(normalized) &&
    !/\/@kamski-js\/frontend\/(?:src|dist)\/internal\/content\./u.test(normalized)
  ) {
    return "the resolved path is a server-only entry point";
  }
  return null;
}

function specifierReason(bare: string, query: string, source: string): string | null {
  const head = bare.includes("/") ? bare.slice(0, bare.indexOf("/")) : bare;
  if ((bare.includes(".env") || bare.includes(".dev.vars")) && ENV_FILE.test(basename(bare))) {
    return "environment files stay on the server";
  }
  if (query !== "" && EMBEDDING_QUERY.test(query) && CODE_FILE.test(bare)) {
    return "raw, url, and inline imports of code files embed the file contents in the browser bundle";
  }
  if (bare.startsWith("node:") || NODE_BUILTINS.has(head)) {
    return `Node.js builtin "${source}" is not available in the browser`;
  }
  if (
    bare.startsWith("@kamski-js/") &&
    FORBIDDEN_SPECIFIERS.some((pattern) => pattern.test(bare))
  ) {
    return `"${source}" is a server-only entry point`;
  }
  return null;
}

function resolvedReason(resolved: string, options: ClientBoundaryOptions): string | null {
  const prepared = preparedBoundary(options),
    resolvedStem = stem(resolved),
    serverOnly = resolvedServerOnlyReason(resolved, resolvedStem, prepared);
  if (serverOnly !== null) {
    return serverOnly;
  }
  if (resolved === options.endpointsAbsDir || resolved.startsWith(prepared.endpointsDirSep)) {
    return "endpoint declarations run on the server";
  }
  if (resolvedStem === prepared.serverFileStem) {
    return "the server declaration file runs on the server";
  }
  if (resolvedStem === prepared.contentStem) {
    return "the content declaration file runs at build time";
  }
  if (resolved.endsWith(".workers.ts") || resolved.endsWith(".workers.js")) {
    return "Workers variant modules run on the server";
  }
  const kamskiAt = resolved.lastIndexOf(`${sep}.kamski${sep}`);
  if (kamskiAt !== -1) {
    const generated = resolved.slice(kamskiAt + ".kamski".length + 2);
    if (!GENERATED_CLIENT_MODULES.has(generated)) {
      return `generated module ".kamski/${generated}" is not a browser module`;
    }
  }
  return null;
}

function forbiddenReason(
  source: string,
  importer: string,
  options: ClientBoundaryOptions,
): string | null {
  const queryAt = source.indexOf("?"),
    bare = queryAt === -1 ? source : source.slice(0, queryAt),
    query = queryAt === -1 ? "" : source.slice(queryAt + 1),
    specifier = specifierReason(bare, query, source);
  if (specifier !== null) {
    return specifier;
  }
  const resolved = resolveImportPath(bare, importer);
  return resolved === null ? null : resolvedReason(resolved, options);
}

const ENV_REFERENCE = /\b(?:import\.meta\.env|process\.env)\b/u;

export function assertClientModule(args: { code: string; id: string }): void {
  const id = args.id.replace(/\?.*$/u, "");
  if (id.split(sep).includes("node_modules") || !CODE_FILE.test(id) || id.endsWith(".json")) {
    return;
  }
  const reference = ENV_REFERENCE.exec(args.code);
  if (reference !== null) {
    throw new Error(
      `kamski build: the browser bundle must not read environment values (${reference[0]} in ${id}): environment values stay on the server, and public values reach browser code through page props or the generated client in .kamski/client.ts`,
    );
  }
}

export function assertClientImport(args: {
  source: string;
  importer: string | undefined;
  options: ClientBoundaryOptions;
}): void {
  if (args.importer === undefined) {
    return;
  }
  const reason = forbiddenReason(args.source, args.importer, args.options);
  if (reason !== null) {
    throw new Error(
      `kamski build: the browser bundle must not import "${args.source}" (imported from ${args.importer}): ${reason}. Browser-rendered pages and islands reach server data through the generated client in .kamski/client.ts`,
    );
  }
}

export function clientBoundaryPlugin(options: ClientBoundaryOptions): Plugin {
  return {
    enforce: "pre",
    name: "kamski-client-boundary",
    resolveId(source: string, importer: string | undefined): null {
      assertClientImport({ importer, options, source });
      return null;
    },
    transform(code: string, id: string): null {
      assertClientModule({ code, id });
      return null;
    },
  };
}
