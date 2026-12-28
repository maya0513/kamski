import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { errorMessage, isRecord } from "../config-helpers.ts";
import { resolveConfig, type ResolvedKamskiConfig } from "../config.ts";
import type { StaticHeaderRule } from "../routing/security-headers.ts";

export interface BuildManifest {
  config: ResolvedKamskiConfig;
  feedPaths: string[];
  hasError: boolean;
  hasNotfound: boolean;
  pages: string[];
  staticHeaderRules: StaticHeaderRule[];
  stylesheets: string[];
  version: 3;
}

export type BuildManifestInput = Omit<BuildManifest, "version">;

export function buildManifestPath(root: string): string {
  return join(root, ".kamski", "internal", "build-manifest.json");
}

export async function writeBuildManifest(
  root: string,
  manifest: BuildManifestInput,
): Promise<void> {
  const path = buildManifestPath(root);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ ...manifest, version: 3 }, null, 2)}\n`);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRule(value: unknown): value is StaticHeaderRule {
  return (
    isRecord(value) &&
    typeof value.pattern === "string" &&
    Array.isArray(value.headers) &&
    value.headers.every(
      (header) =>
        Array.isArray(header) &&
        header.length === 2 &&
        typeof header[0] === "string" &&
        typeof header[1] === "string",
    ) &&
    isStringArray(value.detach)
  );
}

function resolveManifestConfig(value: Record<string, unknown>): ResolvedKamskiConfig {
  try {
    return resolveConfig(value);
  } catch (error) {
    throw new Error(`build-manifest.json config does not resolve: ${errorMessage(error)}`, {
      cause: error,
    });
  }
}

async function readManifestJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    throw new Error(`build manifest is missing or unreadable at ${path}: run the build first`);
  }
}

export async function readBuildManifest(root: string): Promise<BuildManifest> {
  const path = buildManifestPath(root);
  const parsed = await readManifestJson(path);
  if (!isRecord(parsed) || parsed.version !== 3) {
    throw new Error(`build manifest has an unsupported version at ${path}: run the build again`);
  }
  if (
    !isRecord(parsed.config) ||
    !isStringArray(parsed.feedPaths) ||
    typeof parsed.hasError !== "boolean" ||
    typeof parsed.hasNotfound !== "boolean" ||
    !isStringArray(parsed.pages) ||
    !Array.isArray(parsed.staticHeaderRules) ||
    !parsed.staticHeaderRules.every(isRule) ||
    !isStringArray(parsed.stylesheets)
  ) {
    throw new Error(`build manifest is malformed at ${path}: run the build again`);
  }
  const config = resolveManifestConfig(parsed.config);
  return {
    config,
    feedPaths: parsed.feedPaths,
    hasError: parsed.hasError,
    hasNotfound: parsed.hasNotfound,
    pages: parsed.pages,
    staticHeaderRules: parsed.staticHeaderRules,
    stylesheets: parsed.stylesheets,
    version: 3,
  };
}
