import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export const PREACT_DEDUPE = ["preact", "preact/hooks", "preact/jsx-runtime"];

const PACKAGES = [
  "frontend",
  "backend",
  "core",
  "validation",
  "stores",
  "auth",
  "content",
  "i18n",
  "images",
] as const;

function packageLayout(dir: string): "src" | "dist" | null {
  if (!existsSync(join(dir, "package.json"))) {
    return null;
  }
  if (existsSync(join(dir, "src", "index.ts"))) {
    return "src";
  }
  if (existsSync(join(dir, "dist", "index.js"))) {
    return "dist";
  }
  return null;
}

function findPackageDir(name: string, start: string): string | null {
  let current = start;
  for (let level = 0; level < 10; level += 1) {
    const candidates = [
      join(current, name),
      join(current, "node_modules", "@kamski-js", name),
      join(current, "@kamski-js", name),
    ];
    for (const candidate of candidates) {
      if (packageLayout(candidate) !== null) {
        return candidate;
      }
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

export function frameworkDir(start: string = import.meta.dirname): string {
  const dir = findPackageDir("frontend", start);
  if (dir === null) {
    return start;
  }
  return join(dir, packageLayout(dir) as string);
}

export interface BackendPaths {
  index: string;
  internal: string;
}

export function frameworkBackendPaths(start: string = import.meta.dirname): BackendPaths | null {
  const dir = findPackageDir("backend", start);
  if (dir === null) {
    return null;
  }
  const layout = packageLayout(dir) as string;
  const extension = layout === "src" ? "ts" : "js";
  return {
    index: join(dir, layout, `index.${extension}`),
    internal: join(dir, layout, `internal.${extension}`),
  };
}

export interface FrameworkEntries {
  auth: string;
  client: string;
  cloudflare: string;
  content: string;
  contentInternal: string;
  core: string;
  coreInternal: string;
  coreNode: string;
  i18n: string;
  i18nInternal: string;
  images: string;
  index: string;
  internal: string;
  internalBuild: string;
  internalDev: string;
  markdown: string;
  node: string;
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

function entryFile(dir: string, relative: string): string {
  const ts = join(dir, `${relative}.ts`);
  if (existsSync(ts)) {
    return ts;
  }
  const js = join(dir, `${relative}.js`);
  if (existsSync(js)) {
    return js;
  }
  return js;
}

function siblingEntry(frontendDir: string, pkg: string, relative: string): string {
  const frontendRoot = dirname(frontendDir);
  const parent = dirname(frontendRoot);
  const candidates = [join(parent, pkg), join(parent, "@kamski-js", pkg)];
  for (const candidate of candidates) {
    const layout = packageLayout(candidate);
    if (layout !== null) {
      return entryFile(join(candidate, layout), relative);
    }
  }
  return relative.split("/").at(-1) as string;
}

export function frameworkEntries(dir: string = frameworkDir()): FrameworkEntries {
  return {
    auth: siblingEntry(dir, "auth", "index"),
    client: entryFile(dir, "client/client"),
    cloudflare: entryFile(dir, "server/cloudflare"),
    content: siblingEntry(dir, "content", "index"),
    contentInternal: siblingEntry(dir, "content", "internal"),
    core: siblingEntry(dir, "core", "index"),
    coreInternal: siblingEntry(dir, "core", "internal"),
    coreNode: siblingEntry(dir, "core", "node"),
    i18n: siblingEntry(dir, "i18n", "index"),
    i18nInternal: siblingEntry(dir, "i18n", "internal"),
    images: siblingEntry(dir, "images", "index"),
    index: entryFile(dir, "index"),
    internal: entryFile(dir, "internal"),
    internalBuild: entryFile(dir, "internal/build"),
    internalDev: entryFile(dir, "internal/dev"),
    markdown: entryFile(dir, "internal/markdown"),
    node: entryFile(dir, "server/node"),
    stores: siblingEntry(dir, "stores", "index"),
    storesD1: siblingEntry(dir, "stores", "d1"),
    storesInternal: siblingEntry(dir, "stores", "internal"),
    storesKv: siblingEntry(dir, "stores", "kv"),
    storesNode: siblingEntry(dir, "stores", "node"),
    storesR2: siblingEntry(dir, "stores", "r2"),
    storesSqlite: siblingEntry(dir, "stores", "sqlite"),
    testing: entryFile(dir, "testing"),
    validation: siblingEntry(dir, "validation", "index"),
    validationInternal: siblingEntry(dir, "validation", "internal"),
  };
}

export interface FrameworkAlias {
  find: RegExp;
  replacement: string;
}

function aliasEntry(specifier: string, replacement: string): FrameworkAlias {
  const escaped = specifier.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  return { find: new RegExp(`^${escaped}$`, "u"), replacement };
}

export function frameworkAlias(
  entries: FrameworkEntries,
  backend: BackendPaths | null,
): FrameworkAlias[] {
  const alias: FrameworkAlias[] = [
    aliasEntry("@kamski-js/frontend", entries.index),
    aliasEntry("@kamski-js/frontend/client", entries.client),
    aliasEntry("@kamski-js/frontend/cloudflare", entries.cloudflare),
    aliasEntry("@kamski-js/frontend/internal", entries.internal),
    aliasEntry("@kamski-js/frontend/internal/build", entries.internalBuild),
    aliasEntry("@kamski-js/frontend/internal/dev", entries.internalDev),
    aliasEntry("@kamski-js/frontend/internal/markdown", entries.markdown),
    aliasEntry("@kamski-js/frontend/node", entries.node),
    aliasEntry("@kamski-js/frontend/testing", entries.testing),
    aliasEntry("@kamski-js/auth", entries.auth),
    aliasEntry("@kamski-js/content", entries.content),
    aliasEntry("@kamski-js/content/internal", entries.contentInternal),
    aliasEntry("@kamski-js/core", entries.core),
    aliasEntry("@kamski-js/core/internal", entries.coreInternal),
    aliasEntry("@kamski-js/core/node", entries.coreNode),
    aliasEntry("@kamski-js/i18n", entries.i18n),
    aliasEntry("@kamski-js/i18n/internal", entries.i18nInternal),
    aliasEntry("@kamski-js/images", entries.images),
    aliasEntry("@kamski-js/stores", entries.stores),
    aliasEntry("@kamski-js/stores/d1", entries.storesD1),
    aliasEntry("@kamski-js/stores/internal", entries.storesInternal),
    aliasEntry("@kamski-js/stores/kv", entries.storesKv),
    aliasEntry("@kamski-js/stores/node", entries.storesNode),
    aliasEntry("@kamski-js/stores/r2", entries.storesR2),
    aliasEntry("@kamski-js/stores/sqlite", entries.storesSqlite),
    aliasEntry("@kamski-js/validation", entries.validation),
    aliasEntry("@kamski-js/validation/internal", entries.validationInternal),
  ];
  if (backend !== null) {
    const backendDir = dirname(backend.index);
    alias.push(
      aliasEntry("@kamski-js/backend", backend.index),
      aliasEntry("@kamski-js/backend/internal", backend.internal),
      aliasEntry("@kamski-js/backend/build", entryFile(backendDir, "build/discovery")),
      aliasEntry("@kamski-js/backend/node", entryFile(backendDir, "server/node")),
      aliasEntry("@kamski-js/backend/testing", entryFile(backendDir, "testing")),
    );
  }
  return alias;
}

export function frameworkRoots(alias: readonly { find: unknown; replacement: string }[]): string[] {
  const roots: string[] = [];
  for (const entry of alias) {
    const normalized = entry.replacement.split("\\").join("/");
    for (const pkg of PACKAGES) {
      for (const layout of ["src", "dist"]) {
        const marker = `/${pkg}/${layout}/`;
        const index = normalized.indexOf(marker);
        if (index !== -1) {
          const root = normalized.slice(0, index + pkg.length + layout.length + 2);
          const restored = entry.replacement.includes("\\") ? root.split("/").join("\\") : root;
          if (!roots.includes(restored)) {
            roots.push(restored);
          }
        }
      }
    }
  }
  return roots;
}

export function frameworkModuleSideEffects(
  alias: readonly { find: unknown; replacement: string }[],
): (id: string) => boolean {
  const roots = frameworkRoots(alias).map((root) => root.split("\\").join("/"));
  return (id: string): boolean => {
    const normalized = id.split("\\").join("/").split("?")[0] as string;
    return !roots.some((root) => normalized === root || normalized.startsWith(`${root}/`));
  };
}
