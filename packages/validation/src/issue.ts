import {
  validationMessage,
  type ValidationMessageCode,
  type ValidationMessageParams,
} from "./messages.ts";
import type { Issue, PathSegment, Result } from "./schema.ts";

export function issueFor(
  path: readonly PathSegment[],
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): Issue {
  return { path: [...path], code, message: validationMessage(code, params), params };
}

export function failure(
  path: readonly PathSegment[],
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): Result<never> {
  return { ok: false, issues: [issueFor(path, code, params)] };
}

export function lengthFailure(
  path: readonly PathSegment[],
  length: number,
  options: {
    minLength: number | undefined;
    maxLength: number | undefined;
    tooShort: ValidationMessageCode;
    tooLong: ValidationMessageCode;
  },
): Result<never> | null {
  const { maxLength, minLength, tooLong, tooShort } = options;
  if (minLength !== undefined && length < minLength) {
    return failure(path, tooShort, { field: fieldName(path), minLength });
  }
  if (maxLength !== undefined && length > maxLength) {
    return failure(path, tooLong, { field: fieldName(path), maxLength });
  }
  return null;
}

export function fieldName(path: readonly PathSegment[]): string {
  const last = path.at(-1);
  return last === undefined ? "value" : String(last);
}
