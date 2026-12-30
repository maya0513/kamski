import type { SchemaDescription } from "./description.ts";
import {
  formatValidationMessage,
  validationMessageTemplates,
  type ValidationMessageCode,
  type ValidationMessageParams,
} from "./messages.ts";

export type PathSegment = string | number;

export interface Issue {
  path: PathSegment[];
  code: string;
  message: string;
  params?: ValidationMessageParams;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: Issue[] };

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: readonly PathSegment[];
}

export type StandardSchemaResult<Output> =
  | { readonly value: Output }
  | { readonly issues: readonly StandardSchemaIssue[] };

export interface StandardSchema<
  Output,
  Input = Output,
  Description extends SchemaDescription = SchemaDescription,
> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: "kamski";
    validate(value: unknown): StandardSchemaResult<Output>;
    readonly types?: { readonly input: Input; readonly output: Output };
  };
  readonly description?: Description;
  readonly hasDefault?: true;
  readonly isOptional?: true;
  readonly _input?: Input;
  readonly _output?: Output;
  run(value: unknown): Result<Output>;
  runAt(value: unknown, path: readonly PathSegment[]): Result<Output>;
}

export type Schema<
  Output,
  Input = unknown,
  Description extends SchemaDescription = SchemaDescription,
> = StandardSchema<Output, Input, Description>;

export interface OptionalSchema<
  Output,
  Input = Output,
  Description extends SchemaDescription = SchemaDescription,
> extends StandardSchema<Output | undefined, Input | undefined, Description> {
  readonly isOptional: true;
  readonly _optionalInput?: Input;
  readonly _optionalOutput?: Output;
}

export interface DefaultSchema<
  Output,
  Input = Output,
  Description extends SchemaDescription = SchemaDescription,
> extends StandardSchema<Output, Input | undefined, Description> {
  readonly hasDefault: true;
  readonly _defaultInput?: Input;
  readonly _defaultOutput?: Output;
}

export type Infer<S> = S extends StandardSchema<infer Output, unknown> ? Output : never;

export type InputOf<S> = S extends { readonly _input?: infer Input } ? Input : never;

export const MAX_ISSUES = 100;

export function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(record, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

export function fieldName(path: readonly PathSegment[]): string {
  const last = path.at(-1);
  return last === undefined ? "value" : String(last);
}

export function issueFor(
  path: readonly PathSegment[],
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): Issue {
  return {
    code,
    message: formatValidationMessage(validationMessageTemplates[code], params),
    params,
    path: [...path],
  };
}

export function appendIssues(existing: readonly Issue[] | null, next: readonly Issue[]): Issue[] {
  const base = existing ?? [];
  if (base.length >= MAX_ISSUES) {
    return [...base];
  }
  return [...base, ...next.slice(0, MAX_ISSUES - base.length)];
}

function frozenCopy<T>(value: T): T;
function frozenCopy(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => frozenCopy(entry)));
  }
  if (typeof value === "object" && value !== null) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      setOwn(copy, key, frozenCopy(entry));
    }
    return Object.freeze(copy);
  }
  return value;
}

export type Validator<Output> = (value: unknown, path: readonly PathSegment[]) => Result<Output>;

export function makeSchema<
  Output,
  Input = Output,
  Description extends SchemaDescription = SchemaDescription,
>(validate: Validator<Output>, description?: Description): Schema<Output, Input, Description> {
  const runAt = (value: unknown, path: readonly PathSegment[]): Result<Output> =>
    validate(value, path);
  return {
    ...(description === undefined ? {} : { description: frozenCopy(description) }),
    run: (value: unknown): Result<Output> => runAt(value, []),
    runAt,
    "~standard": {
      validate: (value: unknown): StandardSchemaResult<Output> => {
        const result = runAt(value, []);
        if (result.ok) {
          return { value: result.value };
        }
        return {
          issues: result.issues.map((issue) =>
            issue.path.length === 0
              ? { message: issue.message }
              : { message: issue.message, path: [...issue.path] },
          ),
        };
      },
      vendor: "kamski",
      version: 1,
    },
  };
}
