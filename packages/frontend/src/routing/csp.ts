export type CspDirectives = Record<string, readonly string[]>;

export type CspConfig = boolean | { directives?: CspDirectives };

const DEFAULT_DIRECTIVES: readonly (readonly [string, readonly string[]])[] = [
  ["default-src", ["'self'"]],
  ["script-src", ["'self'", "'nonce'"]],
  ["style-src", ["'self'", "'unsafe-inline'"]],
  ["img-src", ["'self'", "data:", "blob:", "https:"]],
  ["font-src", ["'self'", "data:"]],
  ["connect-src", ["'self'"]],
  ["media-src", ["'self'", "data:", "blob:", "https:"]],
  ["object-src", ["'none'"]],
  ["base-uri", ["'self'"]],
  ["form-action", ["'self'"]],
  ["frame-ancestors", ["'self'"]],
];

const DIRECTIVE_NAME = /^[a-z][a-z0-9-]*$/u;
const SOURCE_VALUE = /^[^\s;,]+$/u;

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateDirectives(value: unknown): CspDirectives {
  if (!isRecord(value)) {
    throw new Error("kamski config: csp.directives must be an object");
  }
  const directives: CspDirectives = {};
  for (const [name, sources] of Object.entries(value)) {
    if (!DIRECTIVE_NAME.test(name)) {
      throw new Error(`kamski config: csp.directives has an invalid directive name: ${name}`);
    }
    if (!Array.isArray(sources)) {
      throw new TypeError(`kamski config: csp.directives.${name} must be an array of sources`);
    }
    const seen = new Set<string>();
    for (const source of sources) {
      if (
        typeof source !== "string" ||
        !SOURCE_VALUE.test(source) ||
        source.startsWith("'nonce-")
      ) {
        throw new Error(
          `kamski config: csp.directives.${name} has an invalid source: ${String(source)}`,
        );
      }
      seen.add(source);
    }
    directives[name] = [...seen];
  }
  return directives;
}

export function validateCspConfig(value: unknown): CspConfig {
  if (typeof value === "boolean") {
    return value;
  }
  if (!isRecord(value)) {
    throw new Error("kamski config: csp must be a boolean or an object");
  }
  for (const key of Object.keys(value)) {
    if (key !== "directives") {
      throw new Error(`kamski config: unknown key: csp.${key}`);
    }
  }
  if (value.directives === undefined) {
    return {};
  }
  return { directives: validateDirectives(value.directives) };
}

export interface ContentSecurityPolicyOptions {
  dev?: boolean | undefined;
}

export function contentSecurityPolicy(
  config: CspConfig | undefined,
  nonce?: string,
  options?: ContentSecurityPolicyOptions,
): string | undefined {
  if (config === false) {
    return undefined;
  }
  const declared = typeof config === "object" ? config.directives : undefined,
    merged = new Map<string, readonly string[]>(DEFAULT_DIRECTIVES);
  for (const [name, sources] of Object.entries(declared ?? {})) {
    if (sources.length === 0) {
      merged.delete(name);
    } else {
      merged.set(name, sources);
    }
  }
  const connectSrc = merged.get("connect-src");
  if (options?.dev === true && connectSrc !== undefined) {
    merged.set("connect-src", [...connectSrc, "ws:", "wss:"]);
  }
  const parts: string[] = [];
  for (const [name, sources] of merged) {
    const resolved: string[] = [];
    for (const source of sources) {
      if (source === "'nonce'") {
        if (nonce !== undefined) {
          resolved.push(`'nonce-${nonce}'`);
        }
      } else {
        resolved.push(source);
      }
    }
    if (
      name === "script-src" &&
      nonce !== undefined &&
      !sources.includes("'nonce'") &&
      !resolved.includes("'unsafe-inline'")
    ) {
      resolved.push(`'nonce-${nonce}'`);
    }
    const unique = [...new Set(resolved)];
    if (unique.length > 0) {
      parts.push(`${name} ${unique.join(" ")}`);
    }
  }
  return parts.join("; ");
}

export function staticContentSecurityPolicy(
  config: CspConfig | undefined,
  dev = false,
): string | undefined {
  return contentSecurityPolicy(config, undefined, { dev });
}
