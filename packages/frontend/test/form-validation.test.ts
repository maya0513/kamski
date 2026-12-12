// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ValidationError } from "../src/client/api-client.ts";
import { createFormControls, validationIssuesByField } from "../src/client/form.ts";

function setupForm(): HTMLFormElement {
  document.body.innerHTML = [
    "<form>",
    '<input name="text" value="hello">',
    '<p data-kamski-error-for="text"></p>',
    "</form>",
  ].join("");
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  return form;
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function submit(form: HTMLFormElement): boolean {
  return form.dispatchEvent(new Event("submit", { cancelable: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("validationIssuesByField", () => {
  it("groups messages by the full issue path so same-named fields do not collide", () => {
    const byField = validationIssuesByField([
      { code: "too_small", message: "短すぎます", path: ["body", "text"] },
      { code: "invalid_type", message: "文字列でなければなりません", path: ["body", "text"] },
      { code: "too_big", message: "大きすぎます", path: ["body", "items", 2] },
      { code: "invalid_json", message: "本文が壊れています", path: [] },
      { code: "required", message: "a の名前が必須です", path: ["body", "a", "name"] },
      { code: "required", message: "b の名前が必須です", path: ["body", "b", "name"] },
    ]);
    expect(byField).toEqual({
      "": ["本文が壊れています"],
      "body.a.name": ["a の名前が必須です"],
      "body.b.name": ["b の名前が必須です"],
      "body.items.2": ["大きすぎます"],
      "body.text": ["短すぎます", "文字列でなければなりません"],
    });
  });
});

describe("undisplayed validation errors", () => {
  it("warns about validation errors with no display element instead of dropping them", async () => {
    const form = setupForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const issues = [
      { code: "too_small", message: "入力してください", path: ["body", "text"] },
      { code: "required", message: "住所が必須です", path: ["body", "address", "name"] },
      { code: "required", message: "氏名が必須です", path: ["body", "name"] },
      { code: "invalid_json", message: "本文が壊れています", path: [] },
      { code: "invalid_type", message: "本文全体が不正です", path: ["body"] },
    ];
    const onSubmit = vi.fn((): void => {
      throw new ValidationError(issues, { error: "validation_failed", issues });
    });
    const onError = vi.fn();
    createFormControls(undefined).bind(form, { onError, onSubmit });
    submit(form);
    await flush();
    expect(document.querySelector('[data-kamski-error-for="text"]')?.textContent).toBe(
      "入力してください",
    );
    expect(onError).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain(
      'kamski: the form has no error display element for field(s) "address", "name", "", "body"',
    );
    expect(warn.mock.calls[0]?.[0]).toContain("address: 住所が必須です");
    expect(warn.mock.calls[0]?.[0]).toContain("name: 氏名が必須です");
    expect(warn.mock.calls[0]?.[0]).toContain("本文が壊れています");
    expect(warn.mock.calls[0]?.[0]).toContain("body: 本文全体が不正です");
  });
});
