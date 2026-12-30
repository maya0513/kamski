export type ValidationMessageParams = Readonly<
  Record<string, string | number | boolean | readonly string[]>
>;

export const validationMessageTemplates = {
  array_too_long: "{field} must contain at most {maxLength} items",
  array_too_short: "{field} must contain at least {minLength} items",
  file_too_large: "{field} must be a file of at most {maxSize} bytes",
  invalid_date: "{field} must be a calendar date in YYYY-MM-DD form",
  invalid_email: "{field} must be an email address",
  invalid_event_name: "{field} must be a valid event name",
  invalid_file_type: "{field} must be a file of one of these types: {types}",
  invalid_form_data: "{field} must be valid form data",
  invalid_id: "{field} must be a valid event id",
  invalid_json: "{field} must be valid JSON",
  invalid_retry: "{field} must be a non-negative integer",
  no_union_match: "{field} does not match any of the allowed formats",
  not_a_boolean: "{field} must be a boolean",
  not_a_file: "{field} must be a file",
  not_a_literal: "{field} must be {expected}",
  not_a_number: "{field} must be a number",
  not_a_reference: "{field} must be the id of an entry in the {collection} collection",
  not_a_string: "{field} must be a string",
  not_an_array: "{field} must be an array",
  not_an_event: "{field} must be an event",
  not_an_integer: "{field} must be an integer",
  not_an_object: "{field} must be an object",
  not_null: "{field} must be null",
  pattern_mismatch: "{field} does not match the required format",
  repeated_field: 'body field "{field}" must not be repeated',
  required: "{field} is required",
  stream_error: "the event stream failed: {cause}",
  stream_failed: "the event stream failed",
  string_too_long: "{field} must be at most {maxLength} characters long",
  string_too_short: "{field} must be at least {minLength} characters long",
  too_big: "{field} must be at most {max}",
  too_small: "{field} must be at least {min}",
  undeclared_event: '"{event}" is not a declared event',
  unknown_field: "{field} is not a declared field",
} as const;

export type ValidationMessageCode = keyof typeof validationMessageTemplates;

const PLACEHOLDER = /\{(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\}/gu;

function renderParam(value: string | number | boolean | readonly string[]): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  return JSON.stringify(value);
}

export function formatValidationMessage(template: string, params: ValidationMessageParams): string {
  return template.replaceAll(PLACEHOLDER, (placeholder, name: string) => {
    const value = params[name];
    return value === undefined ? placeholder : renderParam(value);
  });
}

const TEMPLATES_BY_CODE: ReadonlyMap<string, string> = new Map(
  Object.entries(validationMessageTemplates),
);

export function validationMessage(
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): string;
export function validationMessage(
  code: string,
  params: ValidationMessageParams,
): string | undefined;
export function validationMessage(
  code: string,
  params: ValidationMessageParams,
): string | undefined {
  const template = TEMPLATES_BY_CODE.get(code);
  return template === undefined ? undefined : formatValidationMessage(template, params);
}
