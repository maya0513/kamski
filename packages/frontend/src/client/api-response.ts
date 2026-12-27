import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import {
  createApiError,
  createDeclaredApiError,
  createValidationError,
  isValidationFailure,
  type ValidationIssue,
} from "./api-error.ts";
import type { ApiRouteData } from "./api-types.ts";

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

export async function readApiResponse(
  route: ApiRouteData,
  response: Response,
  localizeIssues: (issues: ValidationIssue[]) => ValidationIssue[],
): Promise<unknown> {
  const text = route.method === "HEAD" ? "" : await response.text(),
    declared =
      response.headers.get(DECLARED_ERROR_HEADER) === "1" &&
      (route.errorStatuses?.includes(response.status) ?? false);
  if (declared) {
    throw createDeclaredApiError(
      route.key,
      response.status,
      declaredErrorBody(route, response, text),
    );
  }
  const body: unknown = parseBody(text);
  if (response.status === 400 && isValidationFailure(body)) {
    const issues = localizeIssues(body.issues);
    throw createValidationError(issues, { ...body, issues });
  }
  if (!response.ok) {
    throw createApiError(response.status, body);
  }
  return body;
}
