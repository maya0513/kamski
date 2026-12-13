import { isAbsolute, join, resolve, sep } from "node:path";
import type { Plugin } from "vite";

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

function forbiddenReason(
  source: string,
  importer: string,
  options: ClientBoundaryOptions,
): string | null {
  const bare = source.replace(/\?.*$/u, ""),
    head = bare.includes("/") ? bare.slice(0, bare.indexOf("/")) : bare;
  if (bare.startsWith("node:") || NODE_BUILTINS.has(head)) {
    return `Node.js builtin "${source}" is not available in the browser`;
  }
  if (FORBIDDEN_SPECIFIERS.some((pattern) => pattern.test(bare))) {
    return `"${source}" is a server-only entry point`;
  }
  const resolved = resolveImportPath(bare, importer);
  if (resolved === null) {
    return null;
  }
  if (isInside(resolved, options.endpointsAbsDir)) {
    return "endpoint declarations run on the server";
  }
  const stem = resolved.replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "");
  if (stem === options.serverFile?.replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "")) {
    return "the server declaration file runs on the server";
  }
  if (
    stem === join(options.root, options.contentFile).replace(/\.(?:ts|tsx|js|jsx|mts|mjs)$/u, "")
  ) {
    return "the content declaration file runs at build time";
  }
  if (resolved.endsWith(".workers.ts") || resolved.endsWith(".workers.js")) {
    return "Workers variant modules run on the server";
  }
  const kamskiAt = resolved.lastIndexOf(`${sep}.kamski${sep}`);
  if (kamskiAt !== -1) {
    const generated = resolved.slice(kamskiAt + ".kamski".length + 2);
    if (!["client", "client.ts", "content", "content.ts", "i18n", "i18n.ts"].includes(generated)) {
      return `generated module ".kamski/${generated}" is not a browser module`;
    }
  }
  if (
    resolved.includes(`${sep}server${sep}`) &&
    resolved.includes(`${sep}@kamski-js${sep}frontend${sep}`)
  ) {
    return "the framework server entry is not a browser module";
  }
  return null;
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
  };
}
