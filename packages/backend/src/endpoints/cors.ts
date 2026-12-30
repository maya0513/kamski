import type { Endpoint } from "./endpoint.ts";
import { headerFieldNames } from "./declaration-checks-headers.ts";
import { json } from "./json.ts";
import { transportOf } from "./transport-declaration.ts";
import type { RouteEntry } from "./route-entry.ts";

const SAFELISTED_REQUEST_HEADERS = new Set(["accept", "accept-language", "content-language"]);

function mergeVary(headers: Headers, value: string): void {
  const existing = headers.get("vary");
  if (existing === null) {
    headers.set("vary", value);
    return;
  }
  const parts = existing.split(",").map((part) => part.trim());
  if (parts.includes("*")) {
    return;
  }
  const additions = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((part) => !parts.some((entry) => entry.toLowerCase() === part.toLowerCase()));
  if (additions.length > 0) {
    headers.set("vary", `${existing}, ${additions.join(", ")}`);
  }
}

export function corsOriginAllowed(endpoint: Endpoint, origin: string): boolean {
  const origins = endpoint.cors?.origins ?? [];
  return origins.includes("*") || origins.includes(origin);
}

export function isSameOrigin(request: Request, origin: string): boolean {
  try {
    return new URL(request.url).origin === origin;
  } catch {
    return false;
  }
}

export function applyCorsActualHeaders(
  headers: Headers,
  endpoint: Endpoint,
  request: Request,
): void {
  const { cors } = endpoint;
  if (cors === undefined) {
    return;
  }
  mergeVary(headers, "Origin");
  const origin = request.headers.get("origin");
  if (origin === null || isSameOrigin(request, origin) || !corsOriginAllowed(endpoint, origin)) {
    return;
  }
  headers.set("access-control-allow-origin", cors.origins.includes("*") ? "*" : origin);
  if (cors.credentials) {
    headers.set("access-control-allow-credentials", "true");
  }
  if (cors.exposeHeaders.length > 0) {
    headers.set("access-control-expose-headers", cors.exposeHeaders.join(", "));
  }
}

export function isCorsPreflight(request: Request): boolean {
  return (
    request.method === "OPTIONS" &&
    request.headers.has("origin") &&
    request.headers.has("access-control-request-method")
  );
}

export function derivedAllowHeaders(endpoint: Endpoint): string[] {
  const derived: string[] = [];
  const add = (name: string): void => {
    const lower = name.toLowerCase();
    if (!derived.includes(lower)) {
      derived.push(lower);
    }
  };
  if (endpoint.input?.body !== undefined) {
    add("content-type");
  }
  for (const name of headerFieldNames(endpoint.input?.headers)) {
    add(name);
  }
  if (endpoint.access?.kind === "required") {
    for (const requirement of endpoint.access.requires) {
      const headerName = requirement.openapi?.headerParameter?.name;
      if (headerName !== undefined) {
        add(headerName);
      }
      if (requirement.kamskiKind === "csrf") {
        add(requirement.kamskiHeaderName ?? "x-csrf-token");
      }
    }
  }
  if (endpoint.idempotency !== undefined) {
    add("idempotency-key");
  }
  if (transportOf(endpoint).includes("fetch")) {
    add("x-kamski-transport");
  }
  return derived;
}

function preflightForbidden(): Response {
  const response = json(403, { error: "cors_forbidden" });
  response.headers.set(
    "vary",
    "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  );
  response.headers.set("x-content-type-options", "nosniff");
  return response;
}

export function corsPreflightResponse(entries: readonly RouteEntry[], request: Request): Response {
  const origin = request.headers.get("origin") as string;
  const requestedMethod = request.headers.get("access-control-request-method") as string;
  const target = entries.find((entry) => entry.method === requestedMethod);
  if (
    target === undefined ||
    target.endpoint.cors === undefined ||
    !corsOriginAllowed(target.endpoint, origin)
  ) {
    return preflightForbidden();
  }
  const derived = derivedAllowHeaders(target.endpoint);
  const requestedHeaders = (request.headers.get("access-control-request-headers") ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  const contentTypeAllowed =
    target.endpoint.input?.body !== undefined || SAFELISTED_REQUEST_HEADERS.has("content-type");
  for (const name of requestedHeaders) {
    if (
      !derived.includes(name) &&
      !SAFELISTED_REQUEST_HEADERS.has(name) &&
      !(name === "content-type" && contentTypeAllowed)
    ) {
      return preflightForbidden();
    }
  }
  const { cors } = target.endpoint;
  const headers = new Headers({
    "access-control-allow-methods": entries
      .filter(
        (entry) => entry.endpoint.cors !== undefined && corsOriginAllowed(entry.endpoint, origin),
      )
      .map((entry) => entry.method)
      .join(", "),
    "access-control-allow-origin": cors.origins.includes("*") ? "*" : origin,
    vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    "x-content-type-options": "nosniff",
  });
  if (derived.length > 0) {
    headers.set("access-control-allow-headers", derived.join(", "));
  }
  if (cors.credentials) {
    headers.set("access-control-allow-credentials", "true");
  }
  if (cors.maxAge !== undefined) {
    headers.set("access-control-max-age", String(cors.maxAge));
  }
  return new Response(null, { headers, status: 204 });
}
