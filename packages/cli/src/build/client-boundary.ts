import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { Plugin } from "vite";
import type { FrameworkAlias } from "./framework-paths.ts";
import { assertClientModule, CODE_FILE } from "./client-module-check.ts";
import { posixPath } from "./posix-path.ts";

function boundaryPath(path: string): string {
  return posixPath(path).replace(/^[A-Za-z]:/u, "");
}
export { assertClientModule } from "./client-module-check.ts";

const NODE_BUILTINS: ReadonlySet<string> = new Set(
  "assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib".split(
    " ",
  ),
);

const FORBIDDEN_SPECIFIERS: readonly RegExp[] = [
  /^@kamski-js\/(?:auth|backend|content|images|stores)(?:\/.*)?$/u,
  /^@kamski-js\/core\/node(?:\/.*)?$/u,
  /^@kamski-js\/(?:i18n|validation)\/internal(?:\/.*)?$/u,
  /^@kamski-js\/frontend\/(?:node|cloudflare|internal(?:\/.*)?)$/u,
];

export interface ClientBoundaryOptions {
  root: string;
  endpointsAbsDir: string;
  serverAbsDir: string;
  serverFile: string | null;
  contentFile: string;
  serverOnlyPaths?: readonly string[] | undefined;
  pluginPaths?: readonly string[] | undefined;
  pluginSpecifiers?: readonly string[] | undefined;
  allowedPaths?: readonly string[] | undefined;
  frameworkPaths?: readonly string[] | undefined;
}

const STEM_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".mjs",
]);

function stem(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot !== -1 && STEM_EXTENSIONS.has(path.slice(dot)) ? path.slice(0, dot) : path;
}

function variantPaths(path: string): string[] {
  const parts = path.split(/[\\/]/u),
    index = Math.max(parts.lastIndexOf("src"), parts.lastIndexOf("dist"));
  if (index === -1) {
    return [boundaryPath(path)];
  }
  const variant = [...parts];
  variant[index] = parts[index] === "src" ? "dist" : "src";
  return [boundaryPath(path), boundaryPath(variant.join("/"))];
}

function aliasReplacement(alias: readonly FrameworkAlias[], specifier: string): string | null {
  const entry = alias.find((candidate) =>
    typeof candidate.find === "string"
      ? candidate.find === specifier
      : candidate.find.test(specifier),
  );
  return entry?.replacement ?? null;
}

function frameworkRoot(replacement: string): string | null {
  const parts = replacement.split(/[\\/]/u),
    index = Math.max(parts.lastIndexOf("src"), parts.lastIndexOf("dist"));
  const root = index <= 0 ? "" : parts.slice(0, index).join("/");
  return root === "" ? null : root;
}

export function clientBoundaryOptions(
  options: ClientBoundaryOptions,
  alias: readonly FrameworkAlias[],
): ClientBoundaryOptions {
  const serverOnlyPaths: string[] = [],
    backend = aliasReplacement(alias, "@kamski-js/backend"),
    frontendNode = aliasReplacement(alias, "@kamski-js/frontend/node"),
    stores = aliasReplacement(alias, "@kamski-js/stores"),
    auth = aliasReplacement(alias, "@kamski-js/auth"),
    frontendInternal = aliasReplacement(alias, "@kamski-js/frontend/internal"),
    coreNode = aliasReplacement(alias, "@kamski-js/core/node"),
    content = aliasReplacement(alias, "@kamski-js/content"),
    internalContent = aliasReplacement(alias, "@kamski-js/content/internal");
  for (const entry of [backend, frontendNode, stores, auth, content, internalContent]) {
    if (entry !== null) {
      serverOnlyPaths.push(...variantPaths(dirname(entry)));
    }
  }
  if (frontendInternal !== null) {
    const internalDir = join(dirname(frontendInternal), "internal");
    serverOnlyPaths.push(...variantPaths(frontendInternal), ...variantPaths(internalDir));
  }
  if (coreNode !== null) {
    serverOnlyPaths.push(...variantPaths(coreNode));
  }
  const frameworkPaths = [
    ...new Set(
      alias
        .map((entry) => frameworkRoot(entry.replacement))
        .filter((root): root is string => root !== null),
    ),
  ];
  return { ...options, frameworkPaths, serverOnlyPaths: [...new Set(serverOnlyPaths)] };
}

interface PreparedBoundary {
  allowedStems: ReadonlySet<string>;
  configStem: string;
  contentStem: string;
  endpointsDir: string;
  generatedDir: string;
  pluginSpecifiers: ReadonlySet<string>;
  pluginStems: ReadonlySet<string>;
  serverDir: string;
  serverDirReason: string;
  serverFileStem: string | null;
  serverOnly: readonly { dirSep: string; path: string; stem: string }[];
}

const preparedByOptions = new WeakMap<ClientBoundaryOptions, PreparedBoundary>();

function preparedBoundary(options: ClientBoundaryOptions): PreparedBoundary {
  let prepared = preparedByOptions.get(options);
  if (prepared === undefined) {
    const root = boundaryPath(options.root),
      serverDir = boundaryPath(options.serverAbsDir);
    prepared = {
      allowedStems: new Set(
        (options.allowedPaths ?? []).map((allowed) => stem(boundaryPath(allowed))),
      ),
      configStem: stem(`${root}/kamski.config.ts`),
      contentStem: stem(`${root}/${boundaryPath(options.contentFile)}`),
      endpointsDir: boundaryPath(options.endpointsAbsDir),
      generatedDir: `${root}/.kamski`,
      pluginSpecifiers: new Set(options.pluginSpecifiers),
      pluginStems: new Set((options.pluginPaths ?? []).map((module) => stem(boundaryPath(module)))),
      serverDir,
      serverDirReason: `server-only modules (the "${serverDir.split("/").pop()}/" directory) run on the server`,
      serverFileStem: options.serverFile === null ? null : stem(boundaryPath(options.serverFile)),
      serverOnly: (options.serverOnlyPaths ?? []).map((path) => {
        const normalized = boundaryPath(path);
        return { dirSep: `${normalized}/`, path: normalized, stem: stem(normalized) };
      }),
    };
    preparedByOptions.set(options, prepared);
  }
  return prepared;
}

function resolveImportPath(bare: string, importer: string): string | null {
  if (bare.startsWith(".") || isAbsolute(bare)) {
    return resolve(dirname(importer), bare);
  }
  return null;
}

const ENV_FILE = /^\.(?:env|dev\.vars)(?:\..*)?$/u;
const EMBEDDING_QUERY = /(?:^|&)(?:raw|url|inline)(?:&|=|$)/u;
const GENERATED_CLIENT_MODULES: ReadonlySet<string> = new Set(["client", "i18n", "images"]);

const CONTENT_MODULE_REASON =
  "the generated content module embeds every collection entry, so it runs at build time and on the server, not in the browser: pass entries to islands through page props, or read them through an endpoint with the generated client #kamski/client";

function resolvedServerOnlyReason(
  resolved: string,
  resolvedStem: string,
  prepared: PreparedBoundary,
): string | null {
  if (prepared.allowedStems.has(resolvedStem)) {
    return null;
  }
  for (const entry of prepared.serverOnly) {
    if (
      resolved === entry.path ||
      resolved.startsWith(entry.dirSep) ||
      entry.stem === resolvedStem
    ) {
      return "the resolved path is a server-only entry point";
    }
  }
  if (!resolved.includes("@kamski-js")) {
    return null;
  }
  const normalized = resolved;
  if (
    normalized.includes("/@kamski-js/auth/") ||
    normalized.includes("/@kamski-js/backend/") ||
    normalized.includes("/@kamski-js/content/") ||
    normalized.includes("/@kamski-js/stores/")
  ) {
    return "the resolved path is a server-only entry point";
  }
  if (/\/@kamski-js\/frontend\/(?:src|dist)\/server\//u.test(normalized)) {
    return "the framework server entry is not a browser module";
  }
  if (
    /\/@kamski-js\/core\/(?:src|dist)\/node\./u.test(normalized) ||
    /\/@kamski-js\/frontend\/(?:src|dist)\/internal\./u.test(normalized)
  ) {
    return "the resolved path is a server-only entry point";
  }
  if (/\/@kamski-js\/frontend\/(?:src|dist)\/internal\//u.test(normalized)) {
    return "the resolved path is a server-only entry point";
  }
  return null;
}

const SERVER_ONLY_MODULE = /\.server(?:\.(?:ts|tsx|js|jsx|mts|mjs))?$/u;

function specifierReason(bare: string, query: string | null, source: string): string | null {
  if (bare === "#kamski/content") {
    return CONTENT_MODULE_REASON;
  }
  if (bare.startsWith("#kamski/")) {
    return GENERATED_CLIENT_MODULES.has(bare.slice("#kamski/".length))
      ? null
      : `generated module "${bare}" is not a browser module`;
  }
  const head = bare.includes("/") ? bare.slice(0, bare.indexOf("/")) : bare;
  if (SERVER_ONLY_MODULE.test(bare) && !basename(bare).startsWith("kamski.server")) {
    return 'server-only modules ("*.server.ts") run on the server';
  }
  if ((bare.includes(".env") || bare.includes(".dev.vars")) && ENV_FILE.test(basename(bare))) {
    return "environment files stay on the server";
  }
  if (query !== null && EMBEDDING_QUERY.test(query) && CODE_FILE.test(bare)) {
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

function declarationFileReason(prepared: PreparedBoundary, resolvedStem: string): string | null {
  if (resolvedStem === prepared.contentStem) {
    return "the content declaration file runs at build time";
  }
  if (resolvedStem === prepared.configStem) {
    return "the config declaration file runs at build time";
  }
  return prepared.pluginStems.has(resolvedStem)
    ? "the declared plugin module runs at build time or on the server, outside the browser"
    : null;
}

function resolvedReason(
  resolved: string,
  importer: string,
  options: ClientBoundaryOptions,
): string | null {
  const prepared = preparedBoundary(options),
    resolvedStem = stem(resolved),
    serverOnly = resolvedServerOnlyReason(resolved, resolvedStem, prepared);
  if (serverOnly !== null) {
    return serverOnly;
  }
  if (resolved === prepared.endpointsDir || resolved.startsWith(`${prepared.endpointsDir}/`)) {
    return "endpoint declarations run on the server";
  }
  if (resolvedStem === prepared.serverFileStem) {
    return "the server declaration file runs on the server";
  }
  const declarationReason = declarationFileReason(prepared, resolvedStem);
  if (declarationReason !== null) {
    return declarationReason;
  }
  if (resolved === prepared.serverDir || resolved.startsWith(`${prepared.serverDir}/`)) {
    return prepared.serverDirReason;
  }
  if (resolved.endsWith(".workers.ts") || resolved.endsWith(".workers.js")) {
    return "Workers variant modules run on the server";
  }
  if (SERVER_ONLY_MODULE.test(resolved)) {
    return 'server-only modules ("*.server.ts") run on the server';
  }
  const { generatedDir } = prepared,
    generatedPrefix = `${generatedDir}/`;
  if (resolved === generatedDir || resolved.startsWith(generatedPrefix)) {
    const generated = resolved.slice(generatedPrefix.length),
      generatedStem = stem(generated);
    if (generatedStem === "content") {
      return CONTENT_MODULE_REASON;
    }
    if (importer.startsWith(generatedPrefix)) {
      return GENERATED_CLIENT_MODULES.has(generatedStem)
        ? null
        : `generated module ".kamski/${generated}" is not a browser module`;
    }
    if (GENERATED_CLIENT_MODULES.has(generatedStem)) {
      return `generated modules import by name: use "#kamski/${generatedStem}" instead of a relative path`;
    }
    return `generated module ".kamski/${generated}" is not a browser module`;
  }
  return null;
}

function forbiddenReason(
  source: string,
  importer: string,
  options: ClientBoundaryOptions,
): string | null {
  const queryAt = source.indexOf("?");
  let bare = source;
  let query: string | null = null;
  if (queryAt !== -1) {
    bare = source.slice(0, queryAt);
    query = source.slice(queryAt + 1);
  }
  const specifier = specifierReason(bare, query, source);
  if (specifier !== null) {
    return specifier;
  }
  if (preparedBoundary(options).pluginSpecifiers.has(bare)) {
    return `plugin module "${bare}" is declared for the build or the server and runs outside the browser`;
  }
  const resolved = resolveImportPath(bare, importer);
  return resolved === null
    ? null
    : resolvedReason(boundaryPath(resolved), boundaryPath(resolve(importer)), options);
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
      `kamski build: the browser bundle must not import "${args.source}" (imported from ${args.importer}): ${reason}. Browser-rendered pages and islands reach server data through the generated client #kamski/client`,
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
    async transform(code: string, id: string): Promise<null> {
      await assertClientModule({ code, frameworkPaths: options.frameworkPaths, id });
      return null;
    },
  };
}
