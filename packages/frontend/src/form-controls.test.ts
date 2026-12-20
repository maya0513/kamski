// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createValidationError } from "./client/api-error.ts";
import { createFormControls } from "./client/form.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { submitForm } from "./client.test-helpers.tsx";

function formElement(): HTMLFormElement {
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
  submitForm(form);
  await flush();
  return onSubmit.mock.calls[0]?.[0];
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("createFormControls", () => {
  it("keeps a __proto__ field binding", () => {
    const controls = createFormControls(Object.fromEntries([["__proto__", { required: true }]]));
    expect(Object.hasOwn(controls.fields, "__proto__")).toBe(true);
  });
  it("exposes field bindings named by the declaration", () => {
    const controls = createFormControls({ photo: { required: true }, title: { required: true } });
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo", type: "text" },
      title: { errorFor: "title", name: "title", type: "text" },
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
    submitForm(form);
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
      len: { errorFor: "len", kind: "coerce-number", name: "len", type: "text" },
      title: { errorFor: "title", kind: "string", name: "title", type: "text" },
    });
  });

  it("omits blank values for optional coerced fields and keeps blanks elsewhere", async () => {
    await expect(submitCoerceForm("")).resolves.toEqual({ need: "", title: "T" });
  });

  it("forwards filled values for optional coerced fields as the submitted strings", async () => {
    await expect(submitCoerceForm("12.5")).resolves.toEqual({ len: "12.5", need: "", title: "T" });
  });
});

describe("form submission state and error wiring", () => {
  it("ignores a second submit while one is pending and disables submit controls", async () => {
    document.body.innerHTML =
      '<form><input name="title" value="T"><button type="submit">Save</button>' +
      '<input type="submit" value="Send" disabled></form>';
    const form = formElement(),
      controls = createFormControls({ title: { required: true } });
    let resolveSubmit!: () => void;
    const onSubmit = vi.fn(
      async (): Promise<void> =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    controls.bind(form, { onError: vi.fn(), onSubmit });
    submitForm(form);
    submitForm(form);
    await flush();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(form.getAttribute("aria-busy")).toBe("true");
    const [button, input] = [
      ...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        'button[type="submit"], input[type="submit"]',
      ),
    ];
    expect(button?.disabled).toBe(true);
    expect(input?.disabled).toBe(true);
    resolveSubmit();
    await flush();
    expect(form.hasAttribute("aria-busy")).toBe(false);
    expect(button?.disabled).toBe(false);
    expect(input?.disabled).toBe(true);
    submitForm(form);
    await flush();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    resolveSubmit();
    await flush();
  });

  it("wires error text to controls with describedby, invalid, and focus", async () => {
    document.body.innerHTML =
      '<form><input name="title" value="" aria-describedby="hint"><p id="hint">Hint</p>' +
      '<p data-kamski-error-for="title"></p><p data-kamski-error-for="title"></p>' +
      '<input name="note" value="">' +
      '<p id="note-error" role="status" data-kamski-error-for="note"></p>' +
      '<button type="submit">Save</button></form>';
    const form = formElement(),
      controls = createFormControls({
        note: { required: true },
        title: { required: true },
      });
    let attempt = 0;
    controls.bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        attempt += 1;
        if (attempt === 1) {
          throw createValidationError(
            [
              {
                code: "required",
                message: "title is required",
                path: ["body", "title"],
              },
              { code: "required", message: "note is required", path: ["body", "note"] },
            ],
            { error: "validation_failed", issues: [] },
          );
        }
      },
    });
    const titleErrors = [...form.querySelectorAll<HTMLElement>('[data-kamski-error-for="title"]')],
      [titleError] = titleErrors,
      noteError = form.querySelector<HTMLElement>('[data-kamski-error-for="note"]'),
      title = form.querySelector<HTMLInputElement>('[name="title"]'),
      note = form.querySelector<HTMLInputElement>('[name="note"]');
    expect(titleError?.id).toMatch(/^kamski-error-title-/u);
    expect(titleError?.getAttribute("role")).toBe("alert");
    expect(noteError?.id).toBe("note-error");
    expect(noteError?.getAttribute("role")).toBe("status");
    submitForm(form);
    await flush();
    expect(titleError?.textContent).toBe("title is required");
    expect(title?.getAttribute("aria-invalid")).toBe("true");
    expect(titleErrors[1]?.textContent).toBe("title is required");
    expect(title?.getAttribute("aria-describedby")).toBe(
      `hint ${titleErrors[0]?.id} ${titleErrors[1]?.id}`,
    );
    expect(note?.getAttribute("aria-describedby")).toBe("note-error");
    expect(document.activeElement).toBe(title);
    submitForm(form);
    await flush();
    expect(titleError?.textContent).toBe("");
    expect(title?.hasAttribute("aria-invalid")).toBe(false);
    expect(title?.getAttribute("aria-describedby")).toBe("hint");
    expect(note?.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("form error summary and focus management", () => {
  it("announces a summary and focuses the first invalid control in document order", async () => {
    document.body.innerHTML =
      '<form><div data-kamski-error-summary></div><input name="first" value="">' +
      '<p data-kamski-error-for="first"></p><input name="second" value="">' +
      '<p data-kamski-error-for="second"></p><button type="submit">Save</button></form>';
    const form = formElement();
    createFormControls({ first: { required: true }, second: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw createValidationError(
          [
            { code: "required", message: "second is required", path: ["body", "second"] },
            { code: "required", message: "first is required", path: ["body", "first"] },
          ],
          { error: "validation_failed", issues: [] },
        );
      },
    });
    const summary = form.querySelector<HTMLElement>("[data-kamski-error-summary]");
    expect(summary?.getAttribute("role")).toBe("alert");
    submitForm(form);
    await flush();
    expect(summary?.textContent).toBe("second is required first is required");
    expect(document.activeElement).toBe(form.querySelector('[name="first"]'));
  });

  it("focuses the summary for a non-validation failure and clears it on retry", async () => {
    document.body.innerHTML =
      '<form><div data-kamski-error-summary role="status"></div><input name="title" value="T">' +
      '<button type="submit">Save</button></form>';
    const form = formElement();
    let attempt = 0;
    createFormControls({ title: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        attempt += 1;
        if (attempt === 1) {
          const failure: unknown = "network is down";
          throw failure;
        }
      },
    });
    const summary = form.querySelector<HTMLElement>("[data-kamski-error-summary]");
    submitForm(form);
    await flush();
    expect(summary?.textContent).toBe("network is down");
    expect(summary?.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(summary);
    submitForm(form);
    await flush();
    expect(summary?.textContent).toBe("");
  });

  it("keeps a declared summary tabindex", async () => {
    document.body.innerHTML =
      '<form><div data-kamski-error-summary tabindex="0"></div><input name="title" value="T">' +
      '<button type="submit">Save</button></form>';
    const form = formElement();
    createFormControls({ title: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw new Error("down");
      },
    });
    submitForm(form);
    await flush();
    expect(form.querySelector("[data-kamski-error-summary]")?.getAttribute("tabindex")).toBe("0");
  });

  it("restores focus to the submit button after a successful submit", async () => {
    document.body.innerHTML =
      '<form><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    createFormControls({ title: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        const input = form.querySelector<HTMLInputElement>('input[name="title"]');
        input?.focus();
        input?.blur();
      },
    });
    button?.focus();
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(button);
  });

  it("leaves focus where the submit handler put it", async () => {
    document.body.innerHTML =
      '<form><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]'),
      input = form.querySelector<HTMLInputElement>('input[name="title"]');
    createFormControls({ title: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        input?.focus();
      },
    });
    button?.focus();
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(input);
  });

  it("does not restore focus to a removed submit button", async () => {
    document.body.innerHTML =
      '<form><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    createFormControls({ title: { required: true } }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        button?.remove();
      },
    });
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(document.body);
  });
});
