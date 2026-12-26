import { isHttpToken } from "@kamski-js/core/internal";
import { headerFieldNames } from "./declaration-checks-headers.ts";
import { json, type Endpoint } from "./endpoint.ts";
import type { RouteEntry } from "./route-entry.ts";

const SAFELISTED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "accept",
  "accept-language",
  "content-language",
]);

export function corsAllowHeaders(endpoint: Endpoint): string[] {
  const names: string[] = [],
    add = (name: string): void => {
      const lower = name.toLowerCase();
      if (!names.includes(lower)) {
        names.push(lower);
      }
    };
  if (endpoint.input.body !== undefined) {
    add("content-type");
  }
  if (endpoint.input.headers !== undefined) {
    for (const name of headerFieldNames(endpoint.input.headers)) {
      add(name);
    }
  }
  if (endpoint.idempotency !== undefined) {
    add("idempotency-key");
  }
  if (endpoint.access.kind === "required") {
    for (const req of endpoint.access.requires) {
      if (req.kamskiHeaderName !== undefined) {
        add(req.kamskiHeaderName);
      }
      if (req.openapi?.headerParameter !== undefined) {
        add(req.openapi.headerParameter.name);
      }
    }
  }
  return names;
}

function originAllowed(endpoint: Endpoint, origin: string): boolean {
  const { cors } = endpoint;
  return cors !== undefined && (cors.origins.includes("*") || cors.origins.includes(origin));
}

function sameOrigin(request: Request, origin: string): boolean {
  return URL.canParse(request.url) && new URL(request.url).origin === origin;
}

export type CorsActualDecision = "allowed" | "forbidden" | "none" | "same-origin";

export function corsActualDecision(endpoint: Endpoint, request: Request): CorsActualDecision {
  if (endpoint.cors === undefined) {
    return "none";
  }
  const origin = request.headers.get("origin");
  if (origin === null) {
    return "none";
  }
  if (originAllowed(endpoint, origin)) {
    return "allowed";
  }
  return sameOrigin(request, origin) ? "same-origin" : "forbidden";
}

function appendVary(headers: Headers, values: readonly string[]): void {
  const existing = headers.get("vary");
  if (existing === "*") {
    return;
  }
  const present = new Set((existing ?? "").split(",").map((value) => value.trim().toLowerCase()));
  const missing = values.filter((value) => !present.has(value.toLowerCase()));
  if (missing.length === 0) {
    return;
  }
  headers.set(
    "vary",
    existing === null ? missing.join(", ") : `${existing}, ${missing.join(", ")}`,
  );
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
  appendVary(headers, ["Origin"]);
  const origin = request.headers.get("origin");
  if (origin === null || !originAllowed(endpoint, origin)) {
    return;
  }
  headers.set(
    "access-control-allow-origin",
    cors.credentials || !cors.origins.includes("*") ? origin : "*",
  );
  if (cors.credentials) {
    headers.set("access-control-allow-credentials", "true");
  }
  if (cors.exposeHeaders.length > 0) {
    headers.set("access-control-expose-headers", cors.exposeHeaders.join(", "));
  }
}

export function corsForbiddenResponse(): Response {
  return json(403, { error: "cors_forbidden" });
}

function preflightForbidden(): Response {
  const response = corsForbiddenResponse();
  appendVary(response.headers, [
    "Origin",
    "Access-Control-Request-Method",
    "Access-Control-Request-Headers",
  ]);
  response.headers.set("x-content-type-options", "nosniff");
  return response;
}

function requestedHeadersAllowed(endpoint: Endpoint, request: Request): boolean {
  const declared = request.headers.get("access-control-request-headers");
  if (declared === null) {
    return true;
  }
  const allowed = new Set([...corsAllowHeaders(endpoint), ...SAFELISTED_REQUEST_HEADERS]);
  return declared
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "")
    .every((name) => isHttpToken(name) && allowed.has(name));
}

export function isCorsPreflight(request: Request): boolean {
  return (
    request.method === "OPTIONS" &&
    request.headers.get("origin") !== null &&
    request.headers.get("access-control-request-method") !== null
  );
}

export function corsPreflightResponse(entries: readonly RouteEntry[], request: Request): Response {
  const origin = request.headers.get("origin"),
    requestedMethod = request.headers.get("access-control-request-method"),
    entry = entries.find((candidate) => candidate.method === requestedMethod);
  if (
    origin === null ||
    entry?.endpoint.cors === undefined ||
    !originAllowed(entry.endpoint, origin) ||
    !requestedHeadersAllowed(entry.endpoint, request)
  ) {
    return preflightForbidden();
  }
  const { cors } = entry.endpoint,
    allowMethods = [
      ...new Set(
        entries
          .filter((candidate) => originAllowed(candidate.endpoint, origin))
          .map((candidate) => candidate.method),
      ),
    ],
    allowHeaders = corsAllowHeaders(entry.endpoint),
    headers = new Headers({
      "access-control-allow-methods": allowMethods.join(", "),
      "access-control-allow-origin": cors.credentials || !cors.origins.includes("*") ? origin : "*",
      "x-content-type-options": "nosniff",
    });
  if (allowHeaders.length > 0) {
    headers.set("access-control-allow-headers", allowHeaders.join(", "));
  }
  if (cors.credentials) {
    headers.set("access-control-allow-credentials", "true");
  }
  if (cors.maxAge !== undefined) {
    headers.set("access-control-max-age", String(cors.maxAge));
  }
  appendVary(headers, [
    "Origin",
    "Access-Control-Request-Method",
    "Access-Control-Request-Headers",
  ]);
  return new Response(null, { headers, status: 204 });
}
