import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import {
  createApiError,
  createDeclaredApiError,
  createValidationError,
  isValidationFailure,
  type ValidationIssue,
} from "./api-error.ts";
import type { ApiDeclaredHeader, ApiRouteData } from "./api-types.ts";

function parseBody(text: string): unknown {
  if (text === "") {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function declaredErrorBody(route: ApiRouteData, response: Response, text: string): unknown {
  if (route.method === "HEAD") {
    return null;
  }
  if (route.rawErrorStatuses?.includes(response.status) === true) {
    return text;
  }
  if (text === "") {
    return null;
  }
  return parseBody(text);
}

function missingHeaderError(status: number, body: unknown, name: string): Error {
  return createApiError(
    status,
    body,
    `api response is missing the declared required header "${name}": the server did not send it, or a cross-origin response did not expose it through the cors exposeHeaders declaration`,
  );
}

function pickDeclaredHeaders(args: {
  body: unknown;
  declared: readonly ApiDeclaredHeader[] | undefined;
  response: Response;
  route: ApiRouteData;
}): Record<string, string | undefined> {
  const { body, declared, response, route } = args,
    headers: Record<string, string | undefined> = {};
  for (const header of declared ?? []) {
    const name = header.name.toLowerCase();
    if (name !== "set-cookie") {
      const value = response.headers.get(name);
      if (value === null && header.required) {
        throw missingHeaderError(response.status, body, name);
      }
      headers[name] = value ?? undefined;
    }
  }
  if (route.idempotency === true && response.headers.get("idempotency-replayed") === "true") {
    headers["idempotency-replayed"] = "true";
  }
  return headers;
}

export async function readApiResponse(
  route: ApiRouteData,
  response: Response,
  localizeIssues: (issues: ValidationIssue[]) => ValidationIssue[],
): Promise<{ body: unknown; headers: Record<string, string | undefined> }> {
  const text = route.method === "HEAD" ? "" : await response.text(),
    declared =
      response.headers.get(DECLARED_ERROR_HEADER) === "1" &&
      (route.errorStatuses?.includes(response.status) ?? false);
  if (declared) {
    const body = declaredErrorBody(route, response, text),
      headers = pickDeclaredHeaders({
        body,
        declared: route.errorHeaders?.[String(response.status)],
        response,
        route,
      });
    throw createDeclaredApiError(route.key, response.status, body, headers);
  }
  const body: unknown = parseBody(text);
  if (response.status === 400 && isValidationFailure(body)) {
    const issues = localizeIssues(body.issues);
    throw createValidationError(issues, { ...body, issues });
  }
  if (!response.ok) {
    throw createApiError(response.status, body);
  }
  if (route.noContent === true && text !== "") {
    throw createApiError(
      response.status,
      body,
      `api response for ${route.key} carries a body beside a no-content declaration: the endpoint answers without a body, so the response does not match its declaration`,
    );
  }
  return {
    body,
    headers: pickDeclaredHeaders({ body, declared: route.responseHeaders, response, route }),
  };
}
