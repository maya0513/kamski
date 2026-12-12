import { existsSync } from "node:fs";
import { join } from "node:path";

export function frameworkDir(start: string = import.meta.dirname): string {
  let dir = start;
  for (let i = 0; i < 4; i += 1) {
    if (existsSync(join(dir, "index.ts"))) {
      return dir;
    }
    if (existsSync(join(dir, "index.js")) && existsSync(join(dir, "client", "client.js"))) {
      return dir;
    }
    dir = join(dir, "..");
  }
  return start;
}

export interface FrameworkBackendPaths {
  index: string;
  internal: string;
}

export function frameworkBackendPaths(here: string = frameworkDir()): FrameworkBackendPaths | null {
  const candidates = [
    join(here, "..", "..", "backend"),
    join(here, "..", "..", "..", "@kamski-js", "backend"),
  ];
  for (const base of candidates) {
    if (existsSync(join(base, "dist", "internal.js"))) {
      return {
        index: join(base, "dist", "index.js"),
        internal: join(base, "dist", "internal.js"),
      };
    }
    if (existsSync(join(base, "src", "internal.ts"))) {
      return {
        index: join(base, "src", "index.ts"),
        internal: join(base, "src", "internal.ts"),
      };
    }
  }
  return null;
}

export interface FrameworkEntries {
  index: string;
  client: string;
  content: string;
  i18n: string;
  internal: string;
  markdown: string;
}

function entryFile(here: string, parts: readonly string[]): string {
  const stem = join(here, ...parts);
  return existsSync(`${stem}.ts`) ? `${stem}.ts` : `${stem}.js`;
}

export function frameworkEntries(here: string = frameworkDir()): FrameworkEntries {
  return {
    client: entryFile(here, ["client", "client"]),
    content: entryFile(here, ["content"]),
    i18n: entryFile(here, ["i18n"]),
    index: entryFile(here, ["index"]),
    internal: entryFile(here, ["internal"]),
    markdown: entryFile(here, ["render", "markdown"]),
  };
}

export interface FrameworkAlias {
  find: string | RegExp;
  replacement: string;
}

export function frameworkAlias(
  framework: Pick<FrameworkEntries, "client" | "content" | "i18n" | "index" | "internal">,
  backend: FrameworkBackendPaths | null,
): FrameworkAlias[] {
  const alias: FrameworkAlias[] = [
    { find: "@kamski-js/frontend/client", replacement: framework.client },
    { find: /^@kamski-js\/frontend\/content$/u, replacement: framework.content },
    { find: /^@kamski-js\/frontend\/i18n$/u, replacement: framework.i18n },
    { find: /^@kamski-js\/frontend\/internal$/u, replacement: framework.internal },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
  ];
  if (backend !== null) {
    alias.push(
      { find: /^@kamski-js\/backend$/u, replacement: backend.index },
      { find: /^@kamski-js\/backend\/internal$/u, replacement: backend.internal },
    );
  }
  return alias;
}
