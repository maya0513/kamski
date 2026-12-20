import { errorMessage, isRecord } from "@kamski-js/core/internal";
import {
  assertPluginKnownKeys,
  type PluginOptions,
  type PluginPrepareContribution,
} from "./plugin.ts";

function normalizePreparePath(value: string): string {
  return value.startsWith("./") ? value.slice(2) : value;
}

function hasPlainSegments(path: string): boolean {
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function validatePrepareOutputPath(pluginName: string, value: unknown): string {
  const example = 'a relative path inside the app root such as "public/style.css"';
  if (typeof value !== "string") {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" prepare output path must be ${example}`,
    );
  }
  const path = normalizePreparePath(value);
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("?") ||
    path.includes("#") ||
    path.includes("*") ||
    !hasPlainSegments(path)
  ) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" prepare output path must be ${example}: ${value}`,
    );
  }
  if (path === ".kamski" || path.startsWith(".kamski/")) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" prepare output path must not be inside the ".kamski/" directory, which the framework rewrites: ${value}`,
    );
  }
  return path;
}

function validatePrepareInputGlob(pluginName: string, value: unknown): string {
  const example = 'a relative glob inside the app root such as "styles/**/*.css"';
  if (typeof value !== "string") {
    throw new TypeError(`kamski plugin: plugin "${pluginName}" prepare input must be ${example}`);
  }
  const glob = normalizePreparePath(value);
  if (
    glob.length === 0 ||
    glob.startsWith("/") ||
    glob.includes("\\") ||
    glob.includes("#") ||
    glob.includes("[") ||
    glob.includes("]") ||
    glob.includes("{") ||
    glob.includes("}") ||
    !hasPlainSegments(glob) ||
    glob.split("/").some((segment) => segment.includes("**") && segment !== "**")
  ) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" prepare input must be ${example}, with "**" only as a whole segment and no character classes or brace expansion: ${value}`,
    );
  }
  return glob;
}

function validatePreparePaths(args: {
  pluginName: string;
  kind: "input" | "output";
  value: unknown;
  validate(pluginName: string, entry: unknown): string;
}): string[] {
  const { pluginName, kind, value } = args;
  if (!Array.isArray(value)) {
    throw new TypeError(
      kind === "input"
        ? `kamski plugin: plugin "${pluginName}" prepare contribution must declare its inputs as an array of globs, empty when generation reads no app files`
        : `kamski plugin: plugin "${pluginName}" prepare contribution must declare at least one output`,
    );
  }
  if (kind === "output" && value.length === 0) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" prepare contribution must declare at least one output`,
    );
  }
  const seen = new Set<string>(),
    paths = value.map((entry) => args.validate(pluginName, entry));
  for (const path of paths) {
    if (seen.has(path)) {
      throw new Error(
        `kamski plugin: plugin "${pluginName}" declares prepare ${kind} ${path} twice`,
      );
    }
    seen.add(path);
  }
  return paths;
}

function isGenerateFunction(value: unknown): value is PluginPrepareContribution["generate"] {
  return typeof value === "function";
}

export function assertPreparePluginContribution(
  pluginName: string,
  value: unknown,
): PluginPrepareContribution {
  if (!isRecord(value)) {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" prepare module must export a prepare contribution object or a factory returning one`,
    );
  }
  assertPluginKnownKeys(`plugin "${pluginName}" prepare contribution`, value, [
    "generate",
    "inputs",
    "outputs",
  ]);
  const inputs = validatePreparePaths({
      kind: "input",
      pluginName,
      validate: validatePrepareInputGlob,
      value: value.inputs,
    }),
    outputs = validatePreparePaths({
      kind: "output",
      pluginName,
      validate: validatePrepareOutputPath,
      value: value.outputs,
    });
  if (!isGenerateFunction(value.generate)) {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" prepare contribution generate must be a function that writes the declared outputs`,
    );
  }
  return { generate: value.generate, inputs, outputs };
}

type PluginPrepareFactory = (options: PluginOptions | undefined) => unknown;

function isPluginPrepareFactory(value: unknown): value is PluginPrepareFactory {
  return typeof value === "function";
}

export async function resolvePreparePlugin(
  pluginName: string,
  value: unknown,
  options: PluginOptions | undefined,
): Promise<PluginPrepareContribution> {
  let contribution: unknown = value;
  if (isPluginPrepareFactory(value)) {
    try {
      contribution = await value(options);
    } catch (error) {
      throw new Error(
        `kamski plugin: plugin "${pluginName}" prepare module failed: ${errorMessage(error)}`,
        { cause: error },
      );
    }
  }
  return assertPreparePluginContribution(pluginName, contribution);
}

function prepareSegmentMatches(pattern: string, segment: string): boolean {
  const source = pattern
    .split("")
    .map((char) => {
      if (char === "*") {
        return "[^/]*";
      }
      if (char === "?") {
        return "[^/]";
      }
      return char.replaceAll(/[.+^$()|\\]/gu, String.raw`\$&`);
    })
    .join("");
  return new RegExp(`^${source}$`, "u").test(segment);
}

export function matchPrepareInput(glob: string, path: string): boolean {
  const patterns = glob.split("/"),
    segments = path.split("/"),
    memo = new Map<string, boolean>();
  const match = (patternIndex: number, segmentIndex: number): boolean => {
    const key = `${patternIndex}:${segmentIndex}`,
      cached = memo.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const pattern = patterns[patternIndex],
      segment = segments[segmentIndex];
    let result = false;
    if (pattern === undefined) {
      result = segment === undefined;
    } else if (pattern === "**") {
      result =
        match(patternIndex + 1, segmentIndex) ||
        (segment !== undefined && match(patternIndex, segmentIndex + 1));
    } else if (segment !== undefined) {
      result = prepareSegmentMatches(pattern, segment) && match(patternIndex + 1, segmentIndex + 1);
    }
    memo.set(key, result);
    return result;
  };
  return match(0, 0);
}
