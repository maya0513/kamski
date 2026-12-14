// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createFormControls } from "../src/client/form.ts";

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

describe("createFormControls", () => {
  it("exposes field bindings named by the declaration", () => {
    const controls = createFormControls({ photo: { required: true }, title: { required: true } });
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo" },
      title: { errorFor: "title", name: "title" },
    });
  });

  it("rejects a missing form element instead of staying silent", () => {
    const controls = createFormControls(undefined);
    expect(() => controls.bind(null, { onError: vi.fn(), onSubmit: vi.fn() })).toThrow(
      "form controls bind() received no form element",
    );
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
