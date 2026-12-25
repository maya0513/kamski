export type ValidationMessageParams = Record<string, string | number>;

export const validationMessageTemplates = {
  array_too_long: "{field} must contain at most {maxLength} items",
  array_too_short: "{field} must contain at least {minLength} items",
  file_too_large: "{field} must be at most {maxSize} bytes",
  invalid_date: "{field} must be a calendar date in YYYY-MM-DD form",
  invalid_email: "{field} must be an email address",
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

const compiledMessages = new Map<ValidationMessageCode, MessagePart[]>();

function compiledMessage(code: ValidationMessageCode): MessagePart[] {
  let compiled = compiledMessages.get(code);
  if (compiled === undefined) {
    compiled = compileMessage(validationMessageTemplates[code]);
    compiledMessages.set(code, compiled);
  }
  return compiled;
}

export function validationMessage(
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): string {
  let out = "";
  for (const part of compiledMessage(code)) {
    out += part.literal;
    if (part.name !== null) {
      const value = params[part.name];
      out += value === undefined ? part.raw : String(value);
    }
  }
  return out;
}
