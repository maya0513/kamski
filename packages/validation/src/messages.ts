export type ValidationMessageParams = Record<string, string | number>;

export const validationMessageTemplates = {
  array_too_long: "{field} must contain at most {maxLength} items",
  array_too_short: "{field} must contain at least {minLength} items",
  file_too_large: "{field} must be at most {maxSize} bytes",
  invalid_event_name: "{field} must be the name of a declared event",
  invalid_file_type: "{field} must be a file of one of these types: {types}",
  invalid_form_data: "{field} must be valid form data",
  invalid_id: "{field} must be a string without CR, LF, or NUL",
  invalid_json: "{field} must be valid JSON",
  invalid_retry: "{field} must be a non-negative integer of milliseconds",
  no_union_match: "{field} does not match any of the allowed formats",
  not_a_boolean: "{field} must be a boolean",
  not_a_file: "{field} must be a file",
  not_a_literal: "{field} must be {expected}",
  not_a_number: "{field} must be a number",
  not_a_reference: "{field} must be the id of an entry in the {collection} collection",
  not_a_string: "{field} must be a string",
  not_an_array: "{field} must be an array",
  not_an_event: "the event must be an object with event and data fields",
  not_an_integer: "{field} must be an integer",
  not_an_object: "{field} must be an object",
  not_null: "{field} must be null",
  pattern_mismatch: "{field} does not match the required format",
  required: "{field} is required",
  string_too_long: "{field} must be at most {maxLength} characters long",
  string_too_short: "{field} must be at least {minLength} characters long",
  too_big: "{field} must be at most {max}",
  too_small: "{field} must be at least {min}",
  undeclared_event: '"{event}" is not a declared event',
} as const;

export type ValidationMessageCode = keyof typeof validationMessageTemplates;

export function formatValidationMessage(template: string, params: ValidationMessageParams): string {
  return template.replaceAll(/\{(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\}/gu, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function validationMessage(
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): string {
  return formatValidationMessage(validationMessageTemplates[code], params);
}
