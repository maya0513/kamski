import { failure, fieldName, makeSchema, type Schema } from "./schema.ts";

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_LABEL_LENGTH = 63;
const LOCAL_PATTERN =
  /^[\p{L}\p{M}\p{N}!#$%&'*+\-/=?^_`{|}~]+(?:\.[\p{L}\p{M}\p{N}!#$%&'*+\-/=?^_`{|}~]+)*$/u;
const LABEL_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{N}])?$/u;
const LETTER_PATTERN = /\p{L}/u;

function isEmailAddress(value: string): boolean {
  if (value.length === 0 || value.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@")) {
    return false;
  }
  const local = value.slice(0, at),
    domain = value.slice(at + 1);
  if (local.length > MAX_LOCAL_LENGTH || !LOCAL_PATTERN.test(local)) {
    return false;
  }
  const labels = domain.split(".");
  if (labels.length < 2) {
    return false;
  }
  let topLabel = "";
  for (const label of labels) {
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH || !LABEL_PATTERN.test(label)) {
      return false;
    }
    topLabel = label;
  }
  return topLabel.length >= 2 && LETTER_PATTERN.test(topLabel);
}

export function email(): Schema<string> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "string") {
        return failure(path, "not_a_string", { field: fieldName(path) });
      }
      if (!isEmailAddress(value)) {
        return failure(path, "invalid_email", { field: fieldName(path) });
      }
      return { ok: true, value };
    },
    { format: "email", kind: "string", maxLength: MAX_EMAIL_LENGTH },
  );
}
