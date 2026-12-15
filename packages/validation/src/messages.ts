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

const PLACEHOLDER = /\{(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\}/gu;

export function formatValidationMessage(template: string, params: ValidationMessageParams): string {
  return template.replaceAll(PLACEHOLDER, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

interface MessagePart {
  literal: string;
  name: string | null;
  raw: string;
}

function compileMessage(template: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let cursor = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    parts.push({
      literal: template.slice(cursor, match.index),
      name: match[0].slice(1, -1),
      raw: match[0],
    });
    cursor = match.index + match[0].length;
  }
  parts.push({ literal: template.slice(cursor), name: null, raw: "" });
  return parts;
}

const compiledMessages: Record<ValidationMessageCode, MessagePart[]> = {
  array_too_long: compileMessage(validationMessageTemplates.array_too_long),
  array_too_short: compileMessage(validationMessageTemplates.array_too_short),
  file_too_large: compileMessage(validationMessageTemplates.file_too_large),
  invalid_event_name: compileMessage(validationMessageTemplates.invalid_event_name),
  invalid_file_type: compileMessage(validationMessageTemplates.invalid_file_type),
  invalid_form_data: compileMessage(validationMessageTemplates.invalid_form_data),
  invalid_id: compileMessage(validationMessageTemplates.invalid_id),
  invalid_json: compileMessage(validationMessageTemplates.invalid_json),
  invalid_retry: compileMessage(validationMessageTemplates.invalid_retry),
  no_union_match: compileMessage(validationMessageTemplates.no_union_match),
  not_a_boolean: compileMessage(validationMessageTemplates.not_a_boolean),
  not_a_file: compileMessage(validationMessageTemplates.not_a_file),
  not_a_literal: compileMessage(validationMessageTemplates.not_a_literal),
  not_a_number: compileMessage(validationMessageTemplates.not_a_number),
  not_a_reference: compileMessage(validationMessageTemplates.not_a_reference),
  not_a_string: compileMessage(validationMessageTemplates.not_a_string),
  not_an_array: compileMessage(validationMessageTemplates.not_an_array),
  not_an_event: compileMessage(validationMessageTemplates.not_an_event),
  not_an_integer: compileMessage(validationMessageTemplates.not_an_integer),
  not_an_object: compileMessage(validationMessageTemplates.not_an_object),
  not_null: compileMessage(validationMessageTemplates.not_null),
  pattern_mismatch: compileMessage(validationMessageTemplates.pattern_mismatch),
  required: compileMessage(validationMessageTemplates.required),
  string_too_long: compileMessage(validationMessageTemplates.string_too_long),
  string_too_short: compileMessage(validationMessageTemplates.string_too_short),
  too_big: compileMessage(validationMessageTemplates.too_big),
  too_small: compileMessage(validationMessageTemplates.too_small),
  undeclared_event: compileMessage(validationMessageTemplates.undeclared_event),
};

export function validationMessage(
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): string {
  let out = "";
  for (const part of compiledMessages[code]) {
    out += part.literal;
    if (part.name !== null) {
      const value = params[part.name];
      out += value === undefined ? part.raw : String(value);
    }
  }
  return out;
}
