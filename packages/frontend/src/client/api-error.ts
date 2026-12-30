import { isRecord } from "../config-helpers.ts";

export type ValidationIssueParams = Record<string, string | number | boolean | readonly string[]>;

export interface ValidationIssue {
  code: string;
  message: string;
  params?: ValidationIssueParams | undefined;
  path: (string | number)[];
}

export interface ApiEventParseError extends Error {
  cause: unknown;
  data: string;
  event: string;
  kind: "event-parse";
  name: "ApiEventParseError";
}

export interface ValidationFailure {
  error: "validation_failed";
  issues: ValidationIssue[];
}

export interface ApiError<Body = unknown> extends Error {
  body: Body;
  kind: "api";
  name: "ApiError";
  status: number;
}

export interface DeclaredApiError<
  Status extends number = number,
  Body = unknown,
  Headers extends Record<string, string | undefined> = Record<string, string | undefined>,
> extends Error {
  body: Body;
  headers: Headers;
  key: string;
  kind: "declared";
  name: "DeclaredApiError";
  status: Status;
}

export interface ValidationError extends Error {
  body: ValidationFailure;
  issues: ValidationIssue[];
  kind: "validation";
  name: "ValidationError";
  status: 400;
}

function makeError<Name extends string, Fields extends object>(
  name: Name,
  message: string,
  fields: Fields,
): Error & Fields & { name: Name } {
  const error = new Error(message);
  error.name = name;
  return Object.assign(error, fields, { name });
}

export function createApiError<Body>(status: number, body: Body, message?: string): ApiError<Body> {
  return makeError("ApiError", message ?? `api request failed with status ${status}`, {
    body,
    kind: "api" as const,
    status,
  });
}

export function createDeclaredApiError<Status extends number, Body>(
  key: string,
  status: Status,
  body: Body,
  headers: Record<string, string | undefined> = {},
): DeclaredApiError<Status, Body> {
  return makeError("DeclaredApiError", `api request failed with status ${status}`, {
    body,
    headers,
    key,
    kind: "declared" as const,
    status,
  });
}

export function createValidationError(
  issues: ValidationIssue[],
  body: ValidationFailure,
): ValidationError {
  const summary = issues
    .map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
    )
    .join("; ");
  return makeError(
    "ValidationError",
    summary === ""
      ? "api request failed with status 400"
      : `api request failed with status 400: ${summary}`,
    { body, issues, kind: "validation" as const, status: 400 as const },
  );
}

export function createApiEventParseError(
  event: string,
  data: string,
  cause: unknown,
): ApiEventParseError {
  return makeError("ApiEventParseError", `api event "${event}" did not carry valid JSON data`, {
    cause,
    data,
    event,
    kind: "event-parse" as const,
  });
}

export function isApiEventParseError(value: unknown): value is ApiEventParseError {
  return (
    value instanceof Error &&
    errorKind(value) === "event-parse" &&
    typeof (value as ApiEventParseError).event === "string" &&
    typeof (value as ApiEventParseError).data === "string"
  );
}

function isIssue(value: unknown): value is ValidationIssue {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value.code !== "string" ||
    typeof value.message !== "string" ||
    !Array.isArray(value.path) ||
    !value.path.every((part) => typeof part === "string" || typeof part === "number")
  ) {
    return false;
  }
  if (value.params !== undefined) {
    if (!isRecord(value.params)) {
      return false;
    }
    if (
      !Object.values(value.params).every(
        (param) =>
          typeof param === "string" ||
          typeof param === "number" ||
          typeof param === "boolean" ||
          (Array.isArray(param) && param.every((entry) => typeof entry === "string")),
      )
    ) {
      return false;
    }
  }
  return true;
}

export function isValidationFailure(value: unknown): value is ValidationFailure {
  return (
    isRecord(value) &&
    value.error === "validation_failed" &&
    Array.isArray(value.issues) &&
    value.issues.every((issue) => isIssue(issue))
  );
}

function errorKind(value: unknown): string | undefined {
  if (!(value instanceof Error)) {
    return undefined;
  }
  const { kind } = value as { kind?: unknown };
  return typeof kind === "string" ? kind : undefined;
}

export function isApiError(value: unknown): value is ApiError | DeclaredApiError | ValidationError {
  const kind = errorKind(value);
  if (kind === "api") {
    return typeof (value as ApiError).status === "number";
  }
  if (kind === "declared") {
    return isDeclaredApiError(value);
  }
  if (kind === "validation") {
    return isValidationError(value);
  }
  return false;
}

export function isDeclaredApiError(value: unknown): value is DeclaredApiError {
  if (errorKind(value) !== "declared") {
    return false;
  }
  const candidate = value as DeclaredApiError;
  return (
    typeof candidate.status === "number" &&
    typeof candidate.key === "string" &&
    isRecord(candidate.headers)
  );
}

export function isValidationError(value: unknown): value is ValidationError {
  if (errorKind(value) !== "validation") {
    return false;
  }
  const candidate = value as ValidationError,
    status: unknown = Reflect.get(candidate, "status");
  return status === 400 && Array.isArray(candidate.issues);
}

export function isUnauthorized(value: unknown): value is ApiError<{ error: "unauthorized" }> {
  if (!isApiError(value)) {
    return false;
  }
  const status: unknown = Reflect.get(value, "status"),
    body: unknown = value.body;
  return status === 401 && isRecord(body) && Reflect.get(body, "error") === "unauthorized";
}
