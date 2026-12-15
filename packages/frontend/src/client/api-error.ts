import { formatValidationMessage, type Issue } from "@kamski-js/validation";
import type { ValidationMessages } from "./api-types.ts";

export type ValidationIssue = Issue;

export interface ValidationFailureBody {
  error: "validation_failed";
  issues: ValidationIssue[];
}

export class ApiError<Status extends number = number, Body = unknown> extends Error {
  public readonly status: Status;
  public readonly body: Body;

  public constructor(status: Status, body: Body, message?: string) {
    super(message ?? `api request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export class DeclaredApiError<Status extends number = number, Body = unknown> extends ApiError<
  Status,
  Body
> {
  public readonly key: string;

  public constructor(key: string, status: Status, body: Body) {
    super(status, body);
    this.name = "DeclaredApiError";
    this.key = key;
  }
}

function issueSummary(issue: ValidationIssue): string {
  const path = issue.path.join(".");
  return path === "" ? issue.message : `${path}: ${issue.message}`;
}

export class ValidationError extends ApiError<400, ValidationFailureBody> {
  public readonly issues: ValidationIssue[];

  public constructor(issues: ValidationIssue[], body: ValidationFailureBody) {
    super(
      400,
      body,
      issues.length === 0
        ? undefined
        : `api request failed with status 400: ${issues.map((issue) => issueSummary(issue)).join("; ")}`,
    );
    this.name = "ValidationError";
    this.issues = issues;
  }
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
    error instanceof ApiError &&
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
