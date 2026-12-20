import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { basename as posixBasename, dirname as posixDirname } from "node:path/posix";

export function frameworkPackageDir(
  name: string,
  start: string = import.meta.dirname,
): string | null {
  let dir = start;
  for (let i = 0; i < 10; i += 1) {
    const candidates = [join(dir, "node_modules", "@kamski-js", name), join(dir, "..", name)];
    for (const candidate of candidates) {
      if (existsSync(join(candidate, "package.json"))) {
        return realpathSync(candidate);
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
  return null;
}

function entryDir(packageDir: string): string {
  return existsSync(join(packageDir, "src", "index.ts"))
    ? join(packageDir, "src")
    : join(packageDir, "dist");
}

export function frameworkDir(start: string = import.meta.dirname): string {
  const packageDir = frameworkPackageDir("frontend", start);
  return packageDir === null ? start : entryDir(packageDir);
}

export interface FrameworkBackendPaths {
  index: string;
  internal: string;
}

export function frameworkBackendPaths(
  start: string = import.meta.dirname,
): FrameworkBackendPaths | null {
  const packageDir = frameworkPackageDir("backend", start);
  if (packageDir === null) {
    return null;
  }
  const dir = entryDir(packageDir),
    extension = dir.endsWith("dist") ? "js" : "ts";
  return {
    index: join(dir, `index.${extension}`),
    internal: join(dir, `internal.${extension}`),
  };
}

export interface FrameworkEntries {
  index: string;
  client: string;
  serverClient: string;
  cloudflare: string;
  content: string;
  coreIndex: string;
  coreInternal: string;
  coreNode: string;
  i18n: string;
  i18nInternal: string;
  images: string;
  internal: string;
  internalContent: string;
  internalMarkdown: string;
  markdown: string;
  node: string;
  auth: string;
  stores: string;
  storesD1: string;
  storesInternal: string;
  storesKv: string;
  storesNode: string;
  storesR2: string;
  storesSqlite: string;
  testing: string;
  validation: string;
  validationInternal: string;
}

function entryFile(here: string, parts: readonly string[]): string {
  const stem = join(here, ...parts);
  return existsSync(`${stem}.ts`) ? `${stem}.ts` : `${stem}.js`;
}

function coreEntryFile(start: string, name: string): string {
  return packageEntryFile(start, "core", name);
}

function packageEntryFile(start: string, packageName: string, name: string): string {
  const packageDir = frameworkPackageDir(packageName, start);
  return packageDir === null ? name : entryFile(entryDir(packageDir), [name]);
}

export function frameworkEntries(start: string = import.meta.dirname): FrameworkEntries {
  const here =
    (existsSync(join(start, "index.ts")) || existsSync(join(start, "index.js"))) &&
    (existsSync(join(start, "client", "client.ts")) ||
      existsSync(join(start, "client", "client.js")))
      ? start
      : frameworkDir(start);
  return {
    client: entryFile(here, ["client", "client"]),
    serverClient: entryFile(here, ["client", "server-client"]),
    cloudflare: entryFile(here, ["server", "cloudflare"]),
    content: packageEntryFile(start, "content", "index"),
    coreIndex: coreEntryFile(start, "index"),
    coreInternal: coreEntryFile(start, "internal"),
    coreNode: coreEntryFile(start, "node"),
    i18n: packageEntryFile(start, "i18n", "index"),
    i18nInternal: packageEntryFile(start, "i18n", "internal"),
    images: packageEntryFile(start, "images", "index"),
    index: entryFile(here, ["index"]),
    internal: entryFile(here, ["internal"]),
    internalContent: packageEntryFile(start, "content", "internal"),
    internalMarkdown: entryFile(here, ["internal", "markdown"]),
    markdown: entryFile(here, ["render", "markdown"]),
    node: entryFile(here, ["server", "node"]),
    auth: packageEntryFile(start, "auth", "index"),
    stores: packageEntryFile(start, "stores", "index"),
    storesD1: packageEntryFile(start, "stores", "d1"),
    storesInternal: packageEntryFile(start, "stores", "internal"),
    storesKv: packageEntryFile(start, "stores", "kv"),
    storesNode: packageEntryFile(start, "stores", "node"),
    storesR2: packageEntryFile(start, "stores", "r2"),
    storesSqlite: packageEntryFile(start, "stores", "sqlite"),
    testing: entryFile(here, ["testing"]),
    validation: packageEntryFile(start, "validation", "index"),
    validationInternal: packageEntryFile(start, "validation", "internal"),
  };
}

export interface FrameworkAlias {
  find: string | RegExp;
  replacement: string;
}

export function frameworkAlias(
  framework: FrameworkEntries,
  backend: FrameworkBackendPaths | null,
  clientEntry: string = framework.client,
): FrameworkAlias[] {
  const alias: FrameworkAlias[] = [
    { find: "@kamski-js/frontend/client", replacement: clientEntry },
    { find: /^@kamski-js\/content$/u, replacement: framework.content },
    { find: /^@kamski-js\/i18n\/internal$/u, replacement: framework.i18nInternal },
    { find: /^@kamski-js\/i18n$/u, replacement: framework.i18n },
    { find: /^@kamski-js\/images$/u, replacement: framework.images },
    { find: /^@kamski-js\/frontend\/node$/u, replacement: framework.node },
    { find: /^@kamski-js\/frontend\/testing$/u, replacement: framework.testing },
    { find: /^@kamski-js\/frontend\/internal$/u, replacement: framework.internal },
    {
      find: /^@kamski-js\/frontend\/internal\/markdown$/u,
      replacement: framework.internalMarkdown,
    },
    {
      find: /^@kamski-js\/content\/internal$/u,
      replacement: framework.internalContent,
    },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
    { find: /^@kamski-js\/core\/internal$/u, replacement: framework.coreInternal },
    { find: /^@kamski-js\/core\/node$/u, replacement: framework.coreNode },
    { find: /^@kamski-js\/core$/u, replacement: framework.coreIndex },
    { find: /^@kamski-js\/validation\/internal$/u, replacement: framework.validationInternal },
    { find: /^@kamski-js\/validation$/u, replacement: framework.validation },
    { find: /^@kamski-js\/stores\/internal$/u, replacement: framework.storesInternal },
    { find: /^@kamski-js\/stores\/d1$/u, replacement: framework.storesD1 },
    { find: /^@kamski-js\/stores\/kv$/u, replacement: framework.storesKv },
    { find: /^@kamski-js\/stores\/sqlite$/u, replacement: framework.storesSqlite },
    { find: /^@kamski-js\/stores\/r2$/u, replacement: framework.storesR2 },
    { find: /^@kamski-js\/stores\/node$/u, replacement: framework.storesNode },
    { find: /^@kamski-js\/stores$/u, replacement: framework.stores },
    { find: /^@kamski-js\/auth$/u, replacement: framework.auth },
  ];
  if (backend !== null) {
    alias.push(
      { find: /^@kamski-js\/backend$/u, replacement: backend.index },
      { find: /^@kamski-js\/backend\/internal$/u, replacement: backend.internal },
    );
  }
  return alias;
}

export const PREACT_DEDUPE: readonly string[] = [
  "preact",
  "preact/hooks",
  "@preact/signals",
  "@preact/signals-core",
];

const ENTRY_SUBDIRS: ReadonlySet<string> = new Set(["client", "internal", "server", "sqlite"]);

function posixForm(path: string): string {
  return path.replaceAll("\\", "/");
}

export function frameworkRoots(alias: readonly FrameworkAlias[]): string[] {
  const roots = new Set<string>();
  for (const entry of alias) {
    const parent = posixDirname(posixForm(entry.replacement)),
      root = ENTRY_SUBDIRS.has(posixBasename(parent)) ? posixDirname(parent) : parent;
    if (root.length > 1) {
      roots.add(root);
    }
  }
  return [...roots];
}

export function frameworkModuleSideEffects(
  alias: readonly FrameworkAlias[],
): (id: string) => boolean {
  const prefixes = frameworkRoots(alias).map((root) => `${root}/`);
  return (id: string): boolean => {
    const query = id.indexOf("?"),
      path = posixForm(query === -1 ? id : id.slice(0, query));
    return !prefixes.some((prefix) => path.startsWith(prefix));
  };
}
