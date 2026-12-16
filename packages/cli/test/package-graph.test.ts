import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

interface PackageJson {
  name: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

async function readGraph(): Promise<Map<string, string[]>> {
  const packagesDir = join(import.meta.dirname, "..", "..", "..", "packages");
  const entries = await readdir(packagesDir, { withFileTypes: true });
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
  const manifests = await Promise.all(
    dirs.map(async (dir): Promise<PackageJson | null> => {
      const file = join(packagesDir, dir, "package.json");
      return existsSync(file) ? (JSON.parse(await readFile(file, "utf8")) as PackageJson) : null;
    }),
  );
  const graph = new Map<string, string[]>();
  for (const manifest of manifests) {
    if (manifest !== null) {
      const deps = [manifest.dependencies, manifest.optionalDependencies, manifest.peerDependencies]
        .flatMap((field) => Object.keys(field ?? {}))
        .filter((name) => name.startsWith("@kamski-js/"));
      graph.set(manifest.name, [...new Set(deps)].toSorted());
    }
  }
  return graph;
}

function findCycle(graph: Map<string, readonly string[]>): string[] {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (name: string): string[] => {
    state.set(name, "visiting");
    stack.push(name);
    for (const dep of graph.get(name) ?? []) {
      if (state.get(dep) === "visiting") {
        return [...stack.slice(stack.indexOf(dep)), dep];
      }
      if (state.get(dep) === undefined) {
        const cycle = visit(dep);
        if (cycle.length > 0) {
          return cycle;
        }
      }
    }
    stack.pop();
    state.set(name, "done");
    return [];
  };
  for (const name of graph.keys()) {
    if (state.get(name) === undefined) {
      const cycle = visit(name);
      if (cycle.length > 0) {
        return cycle;
      }
    }
  }
  return [];
}

describe("package dependency graph", () => {
  it("is acyclic across workspace runtime dependencies", async () => {
    const graph = await readGraph();
    expect(graph.size).toBeGreaterThan(0);
    for (const deps of graph.values()) {
      for (const dep of deps) {
        expect(graph.has(dep)).toBe(true);
      }
    }
    expect(findCycle(graph)).toEqual([]);
  });

  it("gives validation and images no @kamski-js dependencies", async () => {
    const graph = await readGraph();
    expect(graph.get("@kamski-js/validation")).toEqual([]);
    expect(graph.get("@kamski-js/images")).toEqual([]);
  });
});
