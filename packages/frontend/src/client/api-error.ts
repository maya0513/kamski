import { formatValidationMessage, type Issue } from "@kamski-js/validation";
import type { ValidationMessages } from "./api-types.ts";

export type ValidationIssue = Issue;

export interface ValidationFailureBody {
  error: "validation_failed";
  issues: ValidationIssue[];
}

export type ApiErrorKind = "api" | "declared" | "validation";

export type ApiError<Status extends number = number, Body = unknown> = Error & {
  readonly body: Body;
  readonly kind: ApiErrorKind;
  readonly status: Status;
};

export type DeclaredApiError<
  Status extends number = number,
  Body = unknown,
  Headers = Record<never, never>,
> = Error & {
  readonly body: Body;
  readonly headers: Headers;
  readonly key: string;
  readonly kind: "declared";
  readonly name: "DeclaredApiError";
  readonly status: Status;
};

export type ValidationError = Error & {
  readonly body: ValidationFailureBody;
  readonly issues: ValidationIssue[];
  readonly kind: "validation";
  readonly name: "ValidationError";
  readonly status: 400;
};

export function createApiError<Status extends number, Body>(
  status: Status,
  body: Body,
  message?: string,
): ApiError<Status, Body> {
  return Object.assign(new Error(message ?? `api request failed with status ${status}`), {
    body,
    kind: "api" as const,
    name: "ApiError",
    status,
  });
}

export function createDeclaredApiError<
  Status extends number,
  Body,
  Headers extends Record<string, string | undefined> = Record<never, never>,
>(
  key: string,
  status: Status,
  body: Body,
  headers: Headers = {} as Headers,
): DeclaredApiError<Status, Body, Headers> {
  return Object.assign(new Error(`api request failed with status ${status}`), {
    body,
    headers,
    key,
    kind: "declared" as const,
    name: "DeclaredApiError" as const,
    status,
  });
}

function issueSummary(issue: ValidationIssue): string {
  const path = issue.path.join(".");
  return path === "" ? issue.message : `${path}: ${issue.message}`;
}

export function createValidationError(
  issues: ValidationIssue[],
  body: ValidationFailureBody,
): ValidationError {
  const message =
    issues.length === 0
      ? "api request failed with status 400"
      : `api request failed with status 400: ${issues.map((issue) => issueSummary(issue)).join("; ")}`;
  return Object.assign(new Error(message), {
    body,
    issues,
    kind: "validation" as const,
    name: "ValidationError" as const,
    status: 400 as const,
  });
}

export function isApiError(error: unknown): error is ApiError {
  return (
    error instanceof Error &&
    "kind" in error &&
    "status" in error &&
    (error.kind === "api" || error.kind === "declared" || error.kind === "validation") &&
    typeof error.status === "number"
  );
}

export function isDeclaredApiError(error: unknown): error is DeclaredApiError {
  return (
    isApiError(error) &&
    error.kind === "declared" &&
    "key" in error &&
    typeof error.key === "string" &&
    "headers" in error &&
    typeof error.headers === "object" &&
    error.headers !== null &&
    !Array.isArray(error.headers)
  );
}

export function isValidationError(error: unknown): error is ValidationError {
  return (
    isApiError(error) &&
    error.kind === "validation" &&
    "issues" in error &&
    Array.isArray(error.issues)
  );
}

function isValidationParams(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return Object.values(value).every(
    (entry) => typeof entry === "string" || typeof entry === "number",
  );
}

function isValidationIssue(value: unknown): value is ValidationIssue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.path) &&
    record.path.every((segment) => typeof segment === "string" || typeof segment === "number") &&
    typeof record.code === "string" &&
    typeof record.message === "string" &&
    isValidationParams(record.params)
  );
}

export function localizeValidationIssues(
  issues: ValidationIssue[],
  catalog: ValidationMessages | undefined,
  locale: string | undefined,
): ValidationIssue[] {
  if (catalog === undefined) {
    return issues;
  }
  const pageLocale =
      locale !== undefined && catalog.messages[locale] !== undefined
        ? locale
        : catalog.defaultLocale,
    localized = catalog.messages[pageLocale],
    fallback = catalog.messages[catalog.defaultLocale];
  return issues.map((issue) => {
    const template = localized?.[issue.code] ?? fallback?.[issue.code];
    if (template === undefined || issue.params === undefined) {
      return issue;
    }
    const message =
      catalog.format?.(pageLocale, template, issue.params) ??
      formatValidationMessage(template, issue.params);
    return { ...issue, message };
  });
}

export interface UnauthorizedErrorBody {
  error: "unauthorized";
}

export function isUnauthorized(error: unknown): error is ApiError<401, UnauthorizedErrorBody> {
  return (
    isApiError(error) &&
    error.status === 401 &&
    typeof error.body === "object" &&
    error.body !== null &&
    (error.body as Record<string, unknown>).error === "unauthorized"
  );
}

export function isValidationFailure(body: unknown): body is ValidationFailureBody {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return (
    record.error === "validation_failed" &&
    Array.isArray(record.issues) &&
    record.issues.every((issue) => isValidationIssue(issue))
  );
}
