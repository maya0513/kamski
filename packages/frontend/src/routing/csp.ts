import { assertKnownKeys, isRecord } from "../config-helpers.ts";

export type CspDirectiveValue = true | readonly string[];

export interface CspConfig {
  directives?: Record<string, CspDirectiveValue> | undefined;
}

export type CspDeclaration = boolean | CspConfig;

const DEFAULT_DIRECTIVES: [string, string[]][] = [
  ["default-src", ["'self'"]],
  ["script-src", ["'self'"]],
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

export function generateCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function resolveSources(args: {
  declared: CspDirectiveValue;
  dev: boolean;
  name: string;
  nonce: string | undefined;
}): string[] | true | null {
  const { declared, dev, name, nonce } = args;
  if (declared === true) {
    return true;
  }
  if (declared.length === 0) {
    return null;
  }
  const sources: string[] = [];
  for (const source of declared) {
    if (source === "'nonce'") {
      if (nonce !== undefined) {
        sources.push(`'nonce-${nonce}'`);
      }
    } else {
      sources.push(source);
    }
  }
  if (
    name === "script-src" &&
    nonce !== undefined &&
    !sources.includes(`'nonce-${nonce}'`) &&
    !sources.includes("'unsafe-inline'")
  ) {
    sources.push(`'nonce-${nonce}'`);
  }
  if (name === "connect-src" && dev) {
    sources.push("ws:", "wss:");
  }
  const deduped = [...new Set(sources)];
  return deduped.length === 0 ? null : deduped;
}

export function contentSecurityPolicy(
  config: CspDeclaration | undefined,
  nonce: string | undefined,
  options: { dev?: boolean | undefined } = {},
): string | undefined {
  if (config === false) {
    return undefined;
  }
  const declared: Record<string, CspDirectiveValue | undefined> =
    typeof config === "object" ? (config.directives ?? {}) : {};
  const dev = options.dev === true,
    parts: string[] = [],
    seen = new Set<string>();
  for (const [name, defaults] of DEFAULT_DIRECTIVES) {
    seen.add(name);
    const value = Object.hasOwn(declared, name) ? declared[name] : defaults;
    if (value !== undefined) {
      const resolved = resolveSources({ declared: value, dev, name, nonce });
      if (resolved === true) {
        parts.push(name);
      } else if (resolved !== null) {
        parts.push(`${name} ${resolved.join(" ")}`);
      }
    }
  }
  for (const [name, value] of Object.entries(declared)) {
    if (!seen.has(name) && value !== undefined) {
      const resolved = resolveSources({ declared: value, dev, name, nonce });
      if (resolved === true) {
        parts.push(name);
      } else if (resolved !== null) {
        parts.push(`${name} ${resolved.join(" ")}`);
      }
    }
  }
  return parts.join("; ");
}

export function staticContentSecurityPolicy(
  config: CspDeclaration | undefined,
  dev?: boolean,
): string | undefined {
  return contentSecurityPolicy(config, undefined, { dev });
}

const DIRECTIVE_NAME = /^[a-z][a-z0-9-]*$/u;
const SOURCE = /^[^\s;,]+$/u;

export function validateCspConfig(value: unknown): CspDeclaration {
  if (typeof value === "boolean") {
    return value;
  }
  if (!isRecord(value)) {
    throw new TypeError("csp must be a boolean or an object");
  }
  assertKnownKeys(value, ["directives"], "csp");
  if (value.directives === undefined) {
    return {};
  }
  if (!isRecord(value.directives)) {
    throw new TypeError("csp.directives must be an object");
  }
  const directives: Record<string, CspDirectiveValue> = {};
  for (const [name, directive] of Object.entries(value.directives)) {
    if (!DIRECTIVE_NAME.test(name)) {
      throw new Error(`csp.directives has an invalid directive name: ${name}`);
    }
    if (directive === true) {
      directives[name] = true;
    } else {
      if (!Array.isArray(directive)) {
        throw new TypeError(`csp.directives.${name} must be true or an array of sources`);
      }
      const sources: string[] = [];
      for (const source of directive) {
        if (
          typeof source !== "string" ||
          !SOURCE.test(source) ||
          (source.startsWith("'nonce-") && source !== "'nonce'")
        ) {
          throw new Error(`csp.directives.${name} has an invalid source: ${String(source)}`);
        }
        if (!sources.includes(source)) {
          sources.push(source);
        }
      }
      directives[name] = sources;
    }
  }
  return { directives };
}
