import { isHttpToken } from "@kamski-js/core/internal";
import type { NormalizedCorsDeclaration } from "./endpoint-options.ts";
import { CORS_SAFELISTED_RESPONSE_HEADERS } from "./declaration-checks-headers.ts";
import { isRecordValue } from "./declaration-checks-schema.ts";

const CORS_OWNED_HEADERS = new Set([
  "access-control-allow-credentials",
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "access-control-max-age",
  "vary",
]);

export function assertCorsDeclaration(
  declaration: unknown,
  context: string,
): NormalizedCorsDeclaration | undefined {
  if (declaration === undefined) {
    return undefined;
  }
  if (!isRecordValue(declaration)) {
    throw new TypeError(
      `${context} declares cors as a non-object: declare { origins, credentials?, exposeHeaders?, maxAge? }`,
    );
  }
  const unknown = Object.keys(declaration).find(
    (key) => !["credentials", "exposeHeaders", "maxAge", "origins"].includes(key),
  );
  if (unknown !== undefined) {
    throw new Error(
      `${context} declares cors with an unknown field "${unknown}": known fields are credentials, exposeHeaders, maxAge, origins; allowMethods and allowHeaders are derived from the endpoint declaration`,
    );
  }
  const origins = assertOrigins(declaration.origins, context);
  if (declaration.credentials !== undefined && typeof declaration.credentials !== "boolean") {
    throw new TypeError(`${context} declares cors.credentials outside a boolean`);
  }
  const credentials = declaration.credentials === true;
  if (credentials && origins.includes("*")) {
    throw new Error(
      `${context} declares cors with credentials: true beside origins ["*"]: a credentialed response must name the origins it trusts`,
    );
  }
  const exposeHeaders = assertExposeHeaders(declaration.exposeHeaders, context);
  let maxAge: number | undefined;
  if (declaration.maxAge !== undefined) {
    if (typeof declaration.maxAge !== "number") {
      throw new TypeError(`${context} declares cors.maxAge outside a number`);
    }
    if (
      !Number.isInteger(declaration.maxAge) ||
      declaration.maxAge < 0 ||
      declaration.maxAge > 86_400
    ) {
      throw new Error(
        `${context} declares cors.maxAge ${declaration.maxAge}: the preflight cache lifetime is whole seconds from 0 to 86400`,
      );
    }
    maxAge = declaration.maxAge;
  }
  return { credentials, exposeHeaders, maxAge, origins };
}

function assertOrigins(value: unknown, context: string): string[] {
  if (!Array.isArray(value) || value.some((origin) => typeof origin !== "string")) {
    throw new TypeError(`${context} declares cors.origins outside an array of serialized origins`);
  }
  const origins = value as string[];
  if (origins.length === 0) {
    throw new Error(`${context} declares cors.origins as an empty array: name at least one origin`);
  }
  if (origins.includes("*") && origins.length > 1) {
    throw new Error(
      `${context} declares cors.origins with "*" beside named origins: declare ["*"] alone or name every origin`,
    );
  }
  const seen = new Set<string>();
  for (const origin of origins) {
    if (seen.has(origin)) {
      throw new Error(`${context} declares cors.origins with the duplicate origin "${origin}"`);
    }
    seen.add(origin);
    if (origin !== "*" && !isSerializedOrigin(origin)) {
      throw new Error(
        `${context} declares cors.origins with "${origin}": each origin is a serialized http or https origin such as "https://partner.example", or exactly ["*"]`,
      );
    }
  }
  return [...origins];
}

function isSerializedOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.origin === origin &&
    url.username === "" &&
    url.password === ""
  );
}

function assertExposeHeaders(value: unknown, context: string): string[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((header) => typeof header !== "string")) {
    throw new TypeError(`${context} declares cors.exposeHeaders outside an array of header names`);
  }
  const headers: string[] = [];
  const seen = new Set<string>();
  for (const header of value as string[]) {
    if (!isHttpToken(header)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with the invalid header name "${header}"`,
      );
    }
    const lower = header.toLowerCase();
    if (seen.has(lower)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with the duplicate header "${lower}"`,
      );
    }
    seen.add(lower);
    if (CORS_OWNED_HEADERS.has(lower)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${lower}": the cors declaration owns that header, so remove it from exposeHeaders`,
      );
    }
    if (CORS_SAFELISTED_RESPONSE_HEADERS.has(lower)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${lower}": browsers already expose that header cross-origin, so remove it from exposeHeaders`,
      );
    }
    headers.push(lower);
  }
  return headers;
}
