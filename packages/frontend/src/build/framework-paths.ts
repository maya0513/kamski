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
  dispatch: string;
  index: string;
  routeTable: string;
}

export function frameworkBackendPaths(here: string = frameworkDir()): FrameworkBackendPaths | null {
  const candidates = [
    join(here, "..", "..", "backend"),
    join(here, "..", "..", "..", "@kamski-js", "backend"),
  ];
  for (const base of candidates) {
    if (existsSync(join(base, "dist", "routing", "route-table.js"))) {
      return {
        dispatch: join(base, "dist", "index.js"),
        index: join(base, "dist", "index.js"),
        routeTable: join(base, "dist", "routing", "route-table.js"),
      };
    }
    if (existsSync(join(base, "src", "routing", "route-table.ts"))) {
      return {
        dispatch: join(base, "src", "endpoints", "dispatch.ts"),
        index: join(base, "src", "index.ts"),
        routeTable: join(base, "src", "routing", "route-table.ts"),
      };
    }
  }
  return null;
}

export interface FrameworkEntries {
  index: string;
  client: string;
  internal: string;
}

function entryFile(here: string, parts: readonly string[]): string {
  const stem = join(here, ...parts);
  return existsSync(`${stem}.ts`) ? `${stem}.ts` : `${stem}.js`;
}

export function frameworkEntries(here: string = frameworkDir()): FrameworkEntries {
  return {
    client: entryFile(here, ["client", "client"]),
    index: entryFile(here, ["index"]),
    internal: entryFile(here, ["internal"]),
  };
}

export interface FrameworkAlias {
  find: string | RegExp;
  replacement: string;
}

export function frameworkAlias(
  framework: Pick<FrameworkEntries, "client" | "index">,
  backendIndex: string | null,
): FrameworkAlias[] {
  const alias: FrameworkAlias[] = [
    { find: "@kamski-js/frontend/client", replacement: framework.client },
    { find: /^@kamski-js\/frontend$/u, replacement: framework.index },
  ];
  if (backendIndex !== null) {
    alias.push({ find: /^@kamski-js\/backend$/u, replacement: backendIndex });
  }
  return alias;
}
