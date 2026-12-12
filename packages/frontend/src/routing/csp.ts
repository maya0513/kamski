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

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let buffer = 0,
    phase = 0,
    nonce = "";
  for (const byte of bytes) {
    buffer = buffer * 256 + byte;
    if (phase === 0) {
      nonce += BASE64URL.charAt(Math.floor(buffer / 4));
      buffer %= 4;
      phase = 1;
    } else if (phase === 1) {
      nonce += BASE64URL.charAt(Math.floor(buffer / 16) % 64);
      buffer %= 16;
      phase = 2;
    } else {
      nonce += BASE64URL.charAt(Math.floor(buffer / 64));
      nonce += BASE64URL.charAt(buffer % 64);
      buffer = 0;
      phase = 0;
    }
  }
  return nonce + BASE64URL.charAt(buffer * 16);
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

const DEFAULT_POLICY_HEAD = "default-src 'self'; script-src 'self' 'nonce-";
const DEFAULT_POLICY_TAIL =
  "'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; " +
  "font-src 'self' data:; connect-src 'self'; media-src 'self' data: blob: https:; " +
  "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
const DEFAULT_POLICY_TAIL_DEV =
  "'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; " +
  "font-src 'self' data:; connect-src 'self' ws: wss:; media-src 'self' data: blob: https:; " +
  "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
const DEFAULT_POLICY_STATIC =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
  "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'self'";
const DEFAULT_POLICY_STATIC_DEV =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ws: wss:; " +
  "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'self'";

function defaultPolicy(nonce: string | undefined, dev: boolean): string {
  if (nonce === undefined) {
    return dev ? DEFAULT_POLICY_STATIC_DEV : DEFAULT_POLICY_STATIC;
  }
  return DEFAULT_POLICY_HEAD + nonce + (dev ? DEFAULT_POLICY_TAIL_DEV : DEFAULT_POLICY_TAIL);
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
    dev = options?.dev === true;
  if (declared === undefined || Object.keys(declared).length === 0) {
    return defaultPolicy(nonce, dev);
  }
  return declaredPolicy(declared, nonce, dev);
}

function mergedDirectives(declared: CspDirectives, dev: boolean): [string, readonly string[]][] {
  const merged: [string, readonly string[]][] = DEFAULT_DIRECTIVES.map(([name, sources]) => [
    name,
    sources,
  ]);
  for (const [name, sources] of Object.entries(declared)) {
    const index = merged.findIndex(([candidate]) => candidate === name);
    if (sources.length === 0) {
      if (index !== -1) {
        merged.splice(index, 1);
      }
    } else if (index === -1) {
      merged.push([name, sources]);
    } else {
      merged[index] = [name, sources];
    }
  }
  if (dev) {
    for (const entry of merged) {
      if (entry[0] === "connect-src") {
        entry[1] = [...entry[1], "ws:", "wss:"];
      }
    }
  }
  return merged;
}

function resolvedSources(
  name: string,
  sources: readonly string[],
  nonce: string | undefined,
): string[] {
  const resolved: string[] = [];
  for (const source of sources) {
    let value: string | undefined = source;
    if (source === "'nonce'") {
      value = nonce === undefined ? undefined : `'nonce-${nonce}'`;
    }
    if (value !== undefined && !resolved.includes(value)) {
      resolved.push(value);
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
  return resolved;
}

function declaredPolicy(declared: CspDirectives, nonce: string | undefined, dev: boolean): string {
  const parts: string[] = [];
  for (const [name, sources] of mergedDirectives(declared, dev)) {
    const resolved = resolvedSources(name, sources, nonce);
    if (resolved.length > 0) {
      parts.push(`${name} ${resolved.join(" ")}`);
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
