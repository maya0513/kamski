import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveConfig, type KamskiConfig } from "../config.ts";
import { writeFileWithDirs } from "./write-file.ts";

export interface BuildManifest {
  config: KamskiConfig;
  feedPaths: string[];
  pages: string[];
  hasError: boolean;
  hasNotfound: boolean;
}

const BUILD_MANIFEST_VERSION = 1;

export function buildManifestPath(root: string): string {
  return join(root, ".kamski", "build-manifest.json");
}

export async function writeBuildManifest(root: string, manifest: BuildManifest): Promise<void> {
  const body = { version: BUILD_MANIFEST_VERSION, ...manifest };
  await writeFileWithDirs(buildManifestPath(root), `${JSON.stringify(body, null, 2)}\n`);
}

function unusableBuildOutput(root: string, reason: string): Error {
  return new Error(
    `kamski: no usable build output in ${join(root, ".kamski")}: run \`kamski build\` first (${reason})`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

async function readManifestJson(root: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(buildManifestPath(root), "utf8")) as unknown;
  } catch {
    throw unusableBuildOutput(root, "build-manifest.json is missing or unreadable");
  }
}

function parseManifestConfig(root: string, value: Record<string, unknown>): KamskiConfig {
  try {
    return resolveConfig(value);
  } catch (error) {
    throw unusableBuildOutput(root, `build-manifest.json config is invalid: ${String(error)}`);
  }
}

export async function readBuildManifest(root: string): Promise<BuildManifest> {
  const parsed = await readManifestJson(root);
  if (!isRecord(parsed) || parsed.version !== BUILD_MANIFEST_VERSION) {
    throw unusableBuildOutput(root, "build-manifest.json has an unsupported version");
  }
  const { feedPaths, hasError, hasNotfound, pages } = parsed;
  if (
    !isRecord(parsed.config) ||
    !isStringArray(feedPaths) ||
    !isStringArray(pages) ||
    typeof hasError !== "boolean" ||
    typeof hasNotfound !== "boolean"
  ) {
    throw unusableBuildOutput(root, "build-manifest.json is malformed");
  }
  return {
    config: parseManifestConfig(root, parsed.config),
    feedPaths,
    hasError,
    hasNotfound,
    pages,
  };
}
