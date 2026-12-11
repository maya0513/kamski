import type { Issue } from "@kamski-js/backend";

export type ValidationIssue = Issue;

export class ApiError extends Error {
  public readonly status: number;
  public readonly body: unknown;

  public constructor(status: number, body: unknown, message?: string) {
    super(message ?? `api request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

function issueSummary(issue: ValidationIssue): string {
  const path = issue.path.join(".");
  return path === "" ? issue.message : `${path}: ${issue.message}`;
}

export class ValidationError extends ApiError {
  public readonly issues: ValidationIssue[];

  public constructor(issues: ValidationIssue[], body: unknown) {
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

function isValidationIssue(value: unknown): value is ValidationIssue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.path) &&
    record.path.every((segment) => typeof segment === "string" || typeof segment === "number") &&
    typeof record.code === "string" &&
    typeof record.message === "string"
  );
}

export function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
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
