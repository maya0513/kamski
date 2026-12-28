import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { here } from "./fixture.test-helpers.ts";

const EXPORT_BLOCK =
  /export\s+(?<typeOnly>type\s+)?\{(?<names>[^}]*)\}\s+from\s+"(?<source>[^"]+)";/gu;

const BACKEND_ONLY = ["setClientIp"];
const FRONTEND_ONLY = [
  "extraPageNumbers",
  "isSafeReturnPath",
  "mutable",
  "optionalReturnPath",
  "safeReturnPath",
  "signInPath",
  "withReturnPath",
];

interface ExportedName {
  kind: "type" | "value";
  source: string;
}

function exportedNames(source: string): Map<string, ExportedName> {
  const names = new Map<string, ExportedName>();
  for (const match of source.matchAll(EXPORT_BLOCK)) {
    for (const part of (match.groups?.names ?? "").split(",")) {
      const trimmed = part.trim();
      if (trimmed !== "") {
        const kind =
          match.groups?.typeOnly !== undefined || trimmed.startsWith("type ") ? "type" : "value";
        names.set(trimmed.replace(/^type\s+/u, ""), { kind, source: match.groups?.source ?? "" });
      }
    }
  }
  return names;
}

function coreOnlyNames(own: Map<string, ExportedName>, other: Map<string, ExportedName>): string[] {
  return [...own.entries()]
    .filter(([name, exported]) => exported.source.startsWith("@kamski-js/core") && !other.has(name))
    .map(([name]) => name)
    .toSorted();
}

describe("core re-export parity", () => {
  it("keeps the backend and frontend core re-exports in step apart from the allowlist", async () => {
    const packagesDir = join(here, "..", ".."),
      [backendSource, frontendSource] = await Promise.all([
        readFile(join(packagesDir, "backend", "src", "index.ts"), "utf8"),
        readFile(join(packagesDir, "frontend", "src", "public.ts"), "utf8"),
      ]),
      backend = exportedNames(backendSource),
      frontend = exportedNames(frontendSource),
      kindMismatches = [...backend.entries()]
        .filter(([name, exported]) => {
          const other = frontend.get(name);
          return (
            other !== undefined &&
            exported.source.startsWith("@kamski-js/core") &&
            other.source.startsWith("@kamski-js/core") &&
            other.kind !== exported.kind
          );
        })
        .map(([name]) => name);
    const sharedCore = [...backend.entries()].filter(
      ([name, exported]) =>
        exported.source.startsWith("@kamski-js/core") &&
        frontend.get(name)?.source.startsWith("@kamski-js/core") === true,
    );
    expect(sharedCore.length).toBeGreaterThan(0);
    expect(
      [...backend.entries()]
        .filter(([name, exported]) => {
          const other = frontend.get(name);
          return other !== undefined && other.source !== exported.source;
        })
        .map(([name]) => name),
    ).toEqual([]);
    expect(coreOnlyNames(backend, frontend)).toEqual(BACKEND_ONLY);
    expect(coreOnlyNames(frontend, backend)).toEqual(FRONTEND_ONLY);
    expect(kindMismatches).toEqual([]);
  });
});
