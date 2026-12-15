import { isRecord, unknownKeyOf } from "@kamski-js/core/internal";

export type CspDirectives = Record<string, readonly string[] | true>;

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

const nonceBytes = new Uint8Array(16);

export function generateCspNonce(): string {
  crypto.getRandomValues(nonceBytes);
  let group = 0,
    count = 0,
    nonce = "";
  for (const byte of nonceBytes) {
    group = group * 256 + byte;
    count += 1;
    if (count === 3) {
      nonce +=
        BASE64URL.charAt(Math.floor(group / 262_144)) +
        BASE64URL.charAt(Math.floor(group / 4096) % 64) +
        BASE64URL.charAt(Math.floor(group / 64) % 64) +
        BASE64URL.charAt(group % 64);
      group = 0;
      count = 0;
    }
  }
  return nonce + BASE64URL.charAt(Math.floor(group / 4)) + BASE64URL.charAt((group % 4) * 16);
}

function validateDirectives(value: unknown): CspDirectives {
  if (!isRecord(value)) {
    throw new TypeError("kamski config: csp.directives must be an object");
  }
  const directives: CspDirectives = {};
  for (const [name, sources] of Object.entries(value)) {
    if (!DIRECTIVE_NAME.test(name)) {
      throw new Error(`kamski config: csp.directives has an invalid directive name: ${name}`);
    }
    if (sources === true) {
      directives[name] = true;
    } else {
      if (!Array.isArray(sources)) {
        throw new TypeError(
          `kamski config: csp.directives.${name} must be true or an array of sources`,
        );
      }
      const seen = new Set<string>();
      for (const source of sources) {
        if (typeof source !== "string") {
          throw new TypeError(
            `kamski config: csp.directives.${name} has an invalid source: ${String(source)}`,
          );
        }
        if (!SOURCE_VALUE.test(source) || source.startsWith("'nonce-")) {
          throw new Error(`kamski config: csp.directives.${name} has an invalid source: ${source}`);
        }
        seen.add(source);
      }
      directives[name] = [...seen];
    }
  }
  return directives;
}

export function validateCspConfig(value: unknown): CspConfig {
  if (typeof value === "boolean") {
    return value;
  }
  if (!isRecord(value)) {
    throw new TypeError("kamski config: csp must be a boolean or an object");
  }
  const key = unknownKeyOf(value, ["directives"]);
  if (key !== undefined) {
    throw new Error(`kamski config: unknown key "csp.${key}": the only known key is directives`);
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
  if (declared === undefined || isEmptyDirectives(declared)) {
    return defaultPolicy(nonce, dev);
  }
  return declaredPolicy(declared, nonce, dev);
}

function isEmptyDirectives(declared: CspDirectives): boolean {
  for (const name in declared) {
    if (Object.hasOwn(declared, name)) {
      return false;
    }
  }
  return true;
}

const DEFAULT_DIRECTIVE_NAMES: ReadonlySet<string> = new Set(
  DEFAULT_DIRECTIVES.map(([name]) => name),
);

function declaredPolicy(declared: CspDirectives, nonce: string | undefined, dev: boolean): string {
  const nonceSource = nonce === undefined ? undefined : `'nonce-${nonce}'`;
  const alreadyResolved = (sources: readonly string[], index: number, value: string): boolean => {
    for (let i = 0; i < index; i += 1) {
      const earlier = sources[i];
      if (earlier === value || (earlier === "'nonce'" && nonceSource === value)) {
        return true;
      }
    }
    return false;
  };
  const appendDirective = (
    out: string,
    name: string,
    sources: readonly string[] | true,
  ): string => {
    if (sources === true) {
      return out === "" ? name : `${out}; ${name}`;
    }
    let part = "";
    for (const [index, source] of sources.entries()) {
      const value = source === "'nonce'" ? nonceSource : source;
      if (value !== undefined && !alreadyResolved(sources, index, value)) {
        part = part === "" ? value : `${part} ${value}`;
      }
    }
    if (
      name === "script-src" &&
      nonceSource !== undefined &&
      !sources.includes("'nonce'") &&
      !sources.includes("'unsafe-inline'")
    ) {
      part = `${part} ${nonceSource}`;
    }
    if (dev && name === "connect-src") {
      for (const extra of ["ws:", "wss:"]) {
        if (!sources.includes(extra)) {
          part = part === "" ? extra : `${part} ${extra}`;
        }
      }
    }
    if (part === "") {
      return out;
    }
    return out === "" ? `${name} ${part}` : `${out}; ${name} ${part}`;
  };
  let out = "";
  for (const [name, defaultSources] of DEFAULT_DIRECTIVES) {
    const sources = Object.hasOwn(declared, name) ? declared[name] : defaultSources;
    if (sources !== undefined && (sources === true || sources.length > 0)) {
      out = appendDirective(out, name, sources);
    }
  }
  for (const name of Object.keys(declared)) {
    const sources = declared[name];
    if (
      !DEFAULT_DIRECTIVE_NAMES.has(name) &&
      sources !== undefined &&
      (sources === true || sources.length > 0)
    ) {
      out = appendDirective(out, name, sources);
    }
  }
  return out;
}

export function staticContentSecurityPolicy(
  config: CspConfig | undefined,
  dev = false,
): string | undefined {
  return contentSecurityPolicy(config, undefined, { dev });
}
