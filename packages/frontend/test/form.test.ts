// @vitest-environment happy-dom
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { FileValue } from "@kamski-js/backend";
import { ValidationError } from "../src/client/api-client.ts";
import {
  bindForm,
  createFormControls,
  validationIssuesByField,
  type FormValues,
  type FormValuesOf,
} from "../src/client/form.ts";

function setupForm(): HTMLFormElement {
  document.body.innerHTML = [
    "<form>",
    '<input name="text" value="hello">',
    '<input name="text" value="second">',
    '<input name="title" value="T">',
    '<p data-kamski-error-for="text"></p>',
    '<p data-kamski-error-for="title"></p>',
    "</form>",
  ].join("");
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  return form;
}

function setupArrayForm(): HTMLFormElement {
  document.body.innerHTML = [
    "<form>",
    '<input name="title" value="T">',
    '<input name="title" value="second">',
    '<input name="tags" value="a">',
    '<input name="tags" value="b">',
    '<p data-kamski-error-for="title"></p>',
    "</form>",
  ].join("");
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  return form;
}

function setupCoerceForm(lenValue: string): HTMLFormElement {
  document.body.innerHTML =
    `<form><input name="len" value="${lenValue}"><input name="flag" value="">` +
    '<input name="need" value=""><input name="title" value="T"></form>';
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  return form;
}

async function submitCoerceForm(lenValue: string): Promise<unknown> {
  const form = setupCoerceForm(lenValue);
  const controls = createFormControls({
    flag: { kind: "coerce-boolean" },
    len: { kind: "coerce-number" },
    need: { kind: "coerce-number", required: true },
    note: { kind: "string" },
    title: { kind: "string", required: true },
  });
  const onSubmit = vi.fn((_values: unknown): void => undefined);
  controls.bind(form, { onError: vi.fn(), onSubmit });
  submit(form);
  await flush();
  return onSubmit.mock.calls[0]?.[0];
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
  it("groups messages by the last path segment", () => {
    const byField = validationIssuesByField([
      { code: "too_small", message: "短すぎます", path: ["body", "text"] },
      { code: "invalid_type", message: "文字列でなければなりません", path: ["body", "text"] },
      { code: "too_big", message: "大きすぎます", path: ["body", "items", 2] },
      { code: "invalid_json", message: "本文が壊れています", path: [] },
    ]);
    expect(byField).toEqual({
      "": ["本文が壊れています"],
      "2": ["大きすぎます"],
      text: ["短すぎます", "文字列でなければなりません"],
    });
  });
});

describe("bindForm", () => {
  it("collects values (first wins) and reports success", async () => {
    const form = setupForm();
    const onSubmit = vi.fn((_values: FormValues): void => undefined);
    const onError = vi.fn();
    const onSuccess = vi.fn();
    bindForm(form, { onError, onSubmit, onSuccess });
    expect(submit(form)).toBe(false);
    await flush();
    expect(onSubmit).toHaveBeenCalledWith({ text: "hello", title: "T" });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("shows validation failures per field", async () => {
    const form = setupForm();
    const issues = [
      { code: "too_small", message: "入力してください", path: ["body", "text"] },
      { code: "too_small", message: "短すぎます", path: ["body", "text"] },
    ];
    const onSubmit = vi.fn((): void => {
      throw new ValidationError(issues, { error: "validation_failed", issues });
    });
    const onError = vi.fn();
    const onSuccess = vi.fn();
    bindForm(form, { onError, onSubmit, onSuccess });
    submit(form);
    await flush();
    const container = document.querySelector('[data-kamski-error-for="text"]');
    expect(container?.textContent).toBe("入力してください 短すぎます");
    const input = document.querySelector('input[name="text"]');
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    const titleContainer = document.querySelector('[data-kamski-error-for="title"]');
    expect(titleContainer?.textContent).toBe("");
    expect(onError).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("marks only the failing field as invalid", async () => {
    const form = setupForm();
    const issues = [{ code: "too_small", message: "入力してください", path: ["body", "text"] }];
    const onSubmit = vi.fn((): void => {
      throw new ValidationError(issues, { error: "validation_failed", issues });
    });
    bindForm(form, { onError: vi.fn(), onSubmit });
    submit(form);
    await flush();
    expect(document.querySelector('input[name="text"]')?.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector('input[name="title"]')?.hasAttribute("aria-invalid")).toBe(false);
  });

  it("shows validation failures from an asynchronously rejecting submit", async () => {
    const form = setupForm();
    const issues = [{ code: "too_small", message: "入力してください", path: ["body", "text"] }];
    const onSubmit = vi.fn(async (): Promise<void> => {
      await Promise.resolve();
      throw new ValidationError(issues, { error: "validation_failed", issues });
    });
    const onError = vi.fn();
    bindForm(form, { onError, onSubmit });
    submit(form);
    await flush();
    const container = document.querySelector('[data-kamski-error-for="text"]');
    expect(container?.textContent).toBe("入力してください");
    expect(onError).not.toHaveBeenCalled();
  });

  it("clears the previous validation display on the next submit", async () => {
    const form = setupForm();
    const issues = [{ code: "too_small", message: "入力してください", path: ["body", "text"] }];
    let failing = true;
    const onSubmit = vi.fn((): void => {
      if (failing) {
        throw new ValidationError(issues, { error: "validation_failed", issues });
      }
    });
    bindForm(form, { onError: vi.fn(), onSubmit });
    submit(form);
    await flush();
    const container = document.querySelector('[data-kamski-error-for="text"]');
    expect(container?.textContent).toBe("入力してください");
    failing = false;
    submit(form);
    await flush();
    expect(container?.textContent).toBe("");
    const input = document.querySelector('input[name="text"]');
    expect(input?.hasAttribute("aria-invalid")).toBe(false);
  });

  it("passes non-validation failures to onError", async () => {
    const form = setupForm();
    const failure = new Error("network down");
    const onSubmit = vi.fn((): void => {
      throw failure;
    });
    const onError = vi.fn();
    bindForm(form, { onError, onSubmit });
    submit(form);
    await flush();
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it("leaves a trace on the console when onError itself throws", async () => {
    const form = setupForm();
    const failure = new Error("handler broke");
    const onSubmit = vi.fn((): void => {
      throw new Error("network down");
    });
    const onError = vi.fn((): void => {
      throw failure;
    });
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    bindForm(form, { onError, onSubmit });
    submit(form);
    await flush();
    expect(consoleSpy).toHaveBeenCalledWith(failure);
  });

  it("stops handling submits after unbind", async () => {
    const form = setupForm();
    const onSubmit = vi.fn();
    const unbind = bindForm(form, { onError: vi.fn(), onSubmit });
    unbind();
    submit(form);
    await flush();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("form value types", () => {
  interface FakeSchema<T, I = T> {
    readonly _output?: T;
    readonly _input?: I;
  }
  interface FakeEndpoint<S, O> {
    readonly __types?: { input: S; output: O };
  }
  interface FakeMultipart<S> {
    readonly kamskiMultipart: true;
    readonly schema: S;
  }

  it("maps file fields to File and text fields to string, keeping optional fields optional", () => {
    type Appraisal = FakeEndpoint<
      { body: FakeSchema<{ note?: string; photo: FileValue; title: string }> },
      { id: string }
    >;
    expectTypeOf<FormValuesOf<Appraisal>>().toEqualTypeOf<{
      note?: string;
      photo: File;
      title: string;
    }>();
  });

  it("unwraps a multipart body declaration before mapping its fields", () => {
    type Upload = FakeEndpoint<
      { body: FakeMultipart<FakeSchema<{ photo: FileValue; title: string }>> },
      { id: string }
    >;
    expectTypeOf<FormValuesOf<Upload>>().toEqualTypeOf<{ photo: File; title: string }>();
  });

  it("maps numbers and booleans to the raw strings a form delivers", () => {
    type Mixed = FakeEndpoint<
      {
        body: FakeSchema<
          { age: number; agree: boolean; count: number },
          { age: number; agree: boolean; count: string }
        >;
      },
      { ok: boolean }
    >;
    expectTypeOf<FormValuesOf<Mixed>>().toEqualTypeOf<{
      age: string;
      agree: string;
      count: string;
    }>();
  });

  it("maps array fields to arrays of entry values, matching declaration-aware collection", () => {
    type WithArrays = FakeEndpoint<
      { body: FakeSchema<{ photos: FileValue[]; tags: string[] }> },
      { ok: boolean }
    >;
    expectTypeOf<FormValuesOf<WithArrays>>().toEqualTypeOf<{ photos: File[]; tags: string[] }>();
  });

  it("does not mistake a file-shaped object field for a file field", () => {
    interface FileShaped {
      name: string;
      type: string;
      size: number;
      arrayBuffer(): Promise<ArrayBuffer>;
      text(): Promise<string>;
    }
    type WithLookalike = FakeEndpoint<
      { body: FakeSchema<{ doc: FileShaped; title: string }> },
      { ok: boolean }
    >;
    expectTypeOf<FormValuesOf<WithLookalike>>().toEqualTypeOf<{ doc: string; title: string }>();
  });

  it("has no fields for an endpoint without a body", () => {
    type Health = FakeEndpoint<Record<string, never>, { ok: boolean }>;
    expectTypeOf<FormValuesOf<Health>>().toEqualTypeOf<Record<string, never>>();
  });

  it("has no fields for a non-object body", () => {
    type TextBody = FakeEndpoint<{ body: FakeSchema<string> }, { ok: boolean }>;
    expectTypeOf<FormValuesOf<TextBody>>().toEqualTypeOf<Record<string, never>>();
    type ArrayBody = FakeEndpoint<{ body: FakeSchema<string[]> }, { ok: boolean }>;
    expectTypeOf<FormValuesOf<ArrayBody>>().toEqualTypeOf<Record<string, never>>();
    type FileBody = FakeEndpoint<{ body: FakeSchema<FileValue> }, { ok: boolean }>;
    expectTypeOf<FormValuesOf<FileBody>>().toEqualTypeOf<Record<string, never>>();
  });
});

describe("createFormControls", () => {
  it("exposes field bindings named by the declaration", () => {
    const controls = createFormControls({ photo: { required: true }, title: { required: true } });
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo" },
      title: { errorFor: "title", name: "title" },
    });
  });

  it("has no fields without declaration metadata", () => {
    const controls = createFormControls(undefined);
    expect(controls.fields).toEqual({});
  });

  it("collects every entry for array fields and the first entry for scalar fields", async () => {
    const form = setupArrayForm();
    const controls = createFormControls({
      tags: { array: true, required: true },
      title: { required: true },
    });
    const onSubmit = vi.fn((_values: unknown): void => undefined);
    controls.bind(form, { onError: vi.fn(), onSubmit });
    submit(form);
    await flush();
    expect(onSubmit).toHaveBeenCalledWith({ tags: ["a", "b"], title: "T" });
  });

  it("warns when a required field is missing from the form", () => {
    const form = setupArrayForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controls = createFormControls({
      photo: { required: true },
      title: { required: true },
    });
    controls.bind(form, { onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('"photo"');
  });

  it("does not warn for required fields supplied outside the form", () => {
    const form = setupArrayForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controls = createFormControls<{ items: string[]; title: string }>({
      items: { array: true, required: true },
      title: { required: true },
    });
    controls.bind(form, { externalFields: ["items"], onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not warn when every required field is present", () => {
    const form = setupArrayForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controls = createFormControls({ tags: { array: true }, title: { required: true } });
    controls.bind(form, { onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).not.toHaveBeenCalled();
  });

  it("exposes the declared kind on each field binding", () => {
    const controls = createFormControls({
      len: { kind: "coerce-number" },
      title: { kind: "string", required: true },
    });
    expect(controls.fields).toEqual({
      len: { errorFor: "len", kind: "coerce-number", name: "len" },
      title: { errorFor: "title", kind: "string", name: "title" },
    });
  });

  it("omits blank values for optional coerced fields and keeps blanks elsewhere", async () => {
    await expect(submitCoerceForm("")).resolves.toEqual({ need: "", title: "T" });
  });

  it("forwards filled values for optional coerced fields as the submitted strings", async () => {
    await expect(submitCoerceForm("12.5")).resolves.toEqual({ len: "12.5", need: "", title: "T" });
  });
});
