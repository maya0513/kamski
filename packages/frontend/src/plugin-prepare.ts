import { errorMessage, isRecord } from "./config-helpers.ts";

export interface PluginPrepareContribution {
  generate(context: { root: string }): void | Promise<void>;
  inputs: string[];
  outputs: string[];
}

function unknownField(
  value: Record<string, unknown>,
  known: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      throw new Error(
        `${where} has an unknown field "${key}": known fields are ${known.join(", ")}`,
      );
    }
  }
}

function normalizeDeclaredPath(value: string): string {
  return value.startsWith("./") ? value.slice(2) : value;
}

function validatePrepareOutput(pluginName: string, value: unknown): string {
  const where = `plugin "${pluginName}" prepare output path`;
  if (typeof value !== "string" || value === "") {
    throw new TypeError(`${where} must be a relative path inside the app root`);
  }
  const normalized = normalizeDeclaredPath(value),
    segments = normalized.split("/");
  if (
    normalized === "" ||
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    normalized.includes("*") ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error(`${where} must be a relative path inside the app root: ${value}`);
  }
  if (segments[0] === ".kamski") {
    throw new Error(`${where} must not be inside the ".kamski/" directory: ${value}`);
  }
  return normalized;
}

function validatePrepareInput(pluginName: string, value: unknown): string {
  const where = `plugin "${pluginName}" prepare input`;
  if (typeof value !== "string" || value === "") {
    throw new TypeError(`${where} must be a relative glob inside the app root`);
  }
  const normalized = normalizeDeclaredPath(value),
    segments = normalized.split("/");
  if (
    normalized === "" ||
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.includes("#") ||
    normalized.includes("[") ||
    normalized.includes("]") ||
    normalized.includes("{") ||
    normalized.includes("}") ||
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        (segment.includes("**") && segment !== "**"),
    )
  ) {
    throw new Error(`${where} must be a relative glob inside the app root: ${value}`);
  }
  return normalized;
}

function isGenerateFunction(value: unknown): value is PluginPrepareContribution["generate"] {
  return typeof value === "function";
}

export function assertPreparePluginContribution(
  pluginName: string,
  value: unknown,
): PluginPrepareContribution {
  const where = `plugin "${pluginName}" prepare contribution`;
  if (!isRecord(value)) {
    throw new TypeError(`${where} must be a prepare contribution object`);
  }
  unknownField(value, ["inputs", "outputs", "generate"], where);
  if (!Array.isArray(value.inputs)) {
    throw new TypeError(`${where} must declare its inputs as an array of globs`);
  }
  if (!Array.isArray(value.outputs) || value.outputs.length === 0) {
    throw new Error(`${where} must declare at least one output`);
  }
  if (!isGenerateFunction(value.generate)) {
    throw new TypeError(`${where} generate must be a function`);
  }
  const inputs: string[] = [];
  for (const input of value.inputs) {
    const normalized = validatePrepareInput(pluginName, input);
    if (inputs.includes(normalized)) {
      throw new Error(`plugin "${pluginName}" declares prepare input ${normalized} twice`);
    }
    inputs.push(normalized);
  }
  const outputs: string[] = [];
  for (const output of value.outputs) {
    const normalized = validatePrepareOutput(pluginName, output);
    if (outputs.includes(normalized)) {
      throw new Error(`plugin "${pluginName}" declares prepare output ${normalized} twice`);
    }
    outputs.push(normalized);
  }
  return {
    generate: value.generate,
    inputs,
    outputs,
  };
}

export async function resolvePreparePlugin(
  pluginName: string,
  exported: unknown,
  options: unknown,
): Promise<PluginPrepareContribution> {
  let value = exported;
  if (typeof exported === "function") {
    try {
      value = await Reflect.apply(exported, undefined, [options]);
    } catch (error) {
      const message = errorMessage(error);
      throw new Error(`plugin "${pluginName}" prepare module failed: ${message}`, { cause: error });
    }
  }
  return assertPreparePluginContribution(pluginName, value);
}

function segmentMatches(pattern: string, segment: string): boolean {
  let regex = "^";
  for (const char of pattern) {
    if (char === "*") {
      regex += "[^/]*";
    } else if (char === "?") {
      regex += "[^/]";
    } else {
      regex += char.replaceAll(/[.*+^${}()|[\]\\]/gu, String.raw`\$&`);
    }
  }
  return new RegExp(`${regex}$`, "u").test(segment);
}

export function matchPrepareInput(pattern: string, path: string): boolean {
  const match = (patternSegments: string[], pathSegments: string[]): boolean => {
    const [segment, ...restPattern] = patternSegments;
    if (segment === undefined) {
      return pathSegments.length === 0;
    }
    if (segment === "**") {
      for (let skip = 0; skip <= pathSegments.length; skip += 1) {
        if (match(restPattern, pathSegments.slice(skip))) {
          return true;
        }
      }
      return false;
    }
    const [head, ...restPath] = pathSegments;
    if (head === undefined) {
      return false;
    }
    return segmentMatches(segment, head) && match(restPattern, restPath);
  };
  return match(pattern.split("/"), path.split("/"));
}
