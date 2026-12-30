import { describe, expect, it } from "vite-plus/test";
import { validationMessage, validationMessageTemplates } from "./index.ts";

describe("validation message catalog", () => {
  it("names the field and the expected shape in every template", () => {
    for (const [code, template] of Object.entries(validationMessageTemplates)) {
      expect(template, code).toMatch(/^\{field\}|^"\{event\}"|^the event|^body field/u);
      expect(template, code).not.toMatch(/\.$/u);
      expect(template, code).toMatch(
        /\bmust\b|\bis required\b|\bis not\b|\bdoes not\b|\bfailed\b/u,
      );
    }
  });

  it("keeps the catalog codes stable and sorted", () => {
    expect(Object.keys(validationMessageTemplates)).toEqual([
      "array_too_long",
      "array_too_short",
      "file_too_large",
      "invalid_date",
      "invalid_email",
      "invalid_event_name",
      "invalid_file_type",
      "invalid_form_data",
      "invalid_id",
      "invalid_json",
      "invalid_retry",
      "no_union_match",
      "not_a_boolean",
      "not_a_file",
      "not_a_literal",
      "not_a_number",
      "not_a_reference",
      "not_a_string",
      "not_an_array",
      "not_an_event",
      "not_an_integer",
      "not_an_object",
      "not_null",
      "pattern_mismatch",
      "repeated_field",
      "required",
      "stream_error",
      "stream_failed",
      "string_too_long",
      "string_too_short",
      "too_big",
      "too_small",
      "undeclared_event",
      "unknown_field",
    ]);
  });

  it("fills the declared file types into the message", () => {
    expect(
      validationMessage("invalid_file_type", { field: "avatar", types: "image/png, image/jpeg" }),
    ).toBe("avatar must be a file of one of these types: image/png, image/jpeg");
  });

  it("leaves a placeholder without a parameter in place", () => {
    expect(validationMessage("required", {})).toBe("{field} is required");
    expect(validationMessage("invalid_form_data", { field: "body" })).toBe(
      "body must be valid form data",
    );
    expect(validationMessage("repeated_field", { field: "name" })).toBe(
      'body field "name" must not be repeated',
    );
    expect(validationMessage("stream_error", { cause: "source broke" })).toBe(
      "the event stream failed: source broke",
    );
    expect(validationMessage("stream_failed", {})).toBe("the event stream failed");
  });
});
