import type { Issue } from "@kamski-js/core";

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
