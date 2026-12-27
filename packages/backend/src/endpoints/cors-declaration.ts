import { isHttpToken } from "@kamski-js/core/internal";

export interface CorsDeclaration {
  credentials?: boolean;
  exposeHeaders?: readonly string[];
  maxAge?: number;
  origins: readonly string[];
}

export interface RuntimeCors {
  credentials: boolean;
  exposeHeaders: readonly string[];
  maxAge: number | undefined;
  origins: readonly string[];
}

const DECLARATION_KEYS = new Set(["credentials", "exposeHeaders", "maxAge", "origins"]);

const SAFELISTED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "cache-control",
  "content-language",
  "content-length",
  "content-type",
  "expires",
  "last-modified",
  "pragma",
]);

const MAX_AGE_SECONDS = 86_400;

export function isCorsSafelistedResponseHeader(name: string): boolean {
  return SAFELISTED_RESPONSE_HEADERS.has(name.toLowerCase());
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function assertOrigins(value: Record<string, unknown>, context: string): readonly string[] {
  const declared = value.origins;
  if (!isStringArray(declared)) {
    throw new TypeError(
      `${context} declares cors.origins outside an array of origin strings: declare the serialized origins that may read responses, such as ["https://partner.example"], or ["*"] for any origin without credentials`,
    );
  }
  if (declared.length === 0) {
    throw new Error(
      `${context} declares cors.origins as an empty array: declare at least one origin, or remove the cors declaration`,
    );
  }
  const origins = declared;
  if (new Set(origins).size !== origins.length) {
    throw new Error(
      `${context} declares cors.origins with a duplicate origin: declare each origin once`,
    );
  }
  if (origins.includes("*") && origins.length > 1) {
    throw new Error(
      `${context} declares cors.origins with "*" beside named origins: "*" already covers every origin, so declare either ["*"] or the named origins`,
    );
  }
  for (const origin of origins.filter((entry) => entry !== "*")) {
    const parsed = URL.canParse(origin) ? new URL(origin) : null;
    if (
      parsed === null ||
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.origin !== origin
    ) {
      throw new Error(
        `${context} declares cors.origins with ${JSON.stringify(origin)}: declare a serialized http or https origin without a path, query, fragment, or default port, such as "https://partner.example" or "http://localhost:3000"`,
      );
    }
  }
  return Object.freeze([...origins]);
}

function assertExposeHeaders(value: Record<string, unknown>, context: string): readonly string[] {
  const declared = value.exposeHeaders;
  if (declared === undefined) {
    return Object.freeze([]);
  }
  if (!isStringArray(declared)) {
    throw new TypeError(
      `${context} declares cors.exposeHeaders outside an array of header names: declare the response headers cross-origin code may read, such as ["x-total-count"]`,
    );
  }
  const names = declared.map((name) => name.toLowerCase());
  for (const declaredName of declared) {
    const name = declaredName.toLowerCase();
    if (!isHttpToken(declaredName)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with an invalid header name: ${declaredName}`,
      );
    }
    if (SAFELISTED_RESPONSE_HEADERS.has(name)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${name}": browsers already expose that header cross-origin, so remove it from exposeHeaders`,
      );
    }
    if (name.startsWith("access-control-") || name === "vary") {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${name}": the cors declaration owns that header, so remove it from exposeHeaders`,
      );
    }
  }
  if (new Set(names).size !== names.length) {
    throw new Error(
      `${context} declares cors.exposeHeaders with a duplicate header: header names are case-insensitive, so declare each header once`,
    );
  }
  return Object.freeze(names);
}

function assertMaxAge(value: Record<string, unknown>, context: string): number | undefined {
  const declared = value.maxAge;
  if (declared === undefined) {
    return undefined;
  }
  if (typeof declared !== "number") {
    throw new TypeError(
      `${context} declares cors.maxAge outside a number: declare the preflight cache lifetime in whole seconds from 0 to ${MAX_AGE_SECONDS}`,
    );
  }
  if (!Number.isInteger(declared) || declared < 0 || declared > MAX_AGE_SECONDS) {
    throw new Error(
      `${context} declares cors.maxAge ${String(declared)}: declare the preflight cache lifetime in whole seconds from 0 to ${MAX_AGE_SECONDS}, the longest lifetime browsers honor`,
    );
  }
  return declared;
}

export function assertCorsDeclaration(value: unknown, context: string): RuntimeCors | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isObjectLike(value)) {
    throw new TypeError(
      `${context} declares cors as a non-object: declare { origins, credentials?, exposeHeaders?, maxAge? }`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!DECLARATION_KEYS.has(key)) {
      throw new Error(
        `${context} declares cors with an unknown field "${key}": known fields are ${[...DECLARATION_KEYS].join(", ")}; allowMethods and allowHeaders are derived from the endpoint declaration`,
      );
    }
  }
  const origins = assertOrigins(value, context),
    exposeHeaders = assertExposeHeaders(value, context),
    maxAge = assertMaxAge(value, context),
    { credentials } = value;
  if (credentials !== undefined && typeof credentials !== "boolean") {
    throw new TypeError(
      `${context} declares cors.credentials outside a boolean: declare credentials: true only when cross-origin requests must carry cookies and the origins are named`,
    );
  }
  if (credentials === true && origins.includes("*")) {
    throw new Error(
      `${context} declares cors with origins ["*"] and credentials: true: a credentialed response must name the origins that may read it, so replace "*" with the trusted origins`,
    );
  }
  return Object.freeze({
    credentials: credentials ?? false,
    exposeHeaders,
    maxAge,
    origins,
  });
}
