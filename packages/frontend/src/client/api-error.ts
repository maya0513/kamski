import type { Issue } from "@kamski-js/backend";

export type ValidationIssue = Issue;

export class ApiError extends Error {
  public readonly status: number;
  public readonly body: unknown;

  public constructor(status: number, body: unknown) {
    super(`api request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export class ValidationError extends ApiError {
  public readonly issues: ValidationIssue[];

  public constructor(issues: ValidationIssue[], body: unknown) {
    super(400, body);
    this.name = "ValidationError";
    this.issues = issues;
  }
}

export function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return record.error === "validation_failed" && Array.isArray(record.issues);
}
