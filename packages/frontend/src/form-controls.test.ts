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
    '<form action="/api/test" method="post">',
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
    `<form action="/api/test" method="post"><input name="len" value="${lenValue}"><input name="flag" value="">` +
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
    bodyFields: {
      flag: { kind: "coerce-boolean" },
      len: { kind: "coerce-number" },
      need: { kind: "coerce-number", required: true },
      note: { kind: "string" },
      title: { kind: "string", required: true },
    },
    path: "/api/test",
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
    const controls = createFormControls({
      bodyFields: Object.fromEntries([["__proto__", { required: true }]]),
      path: "/api/test",
    });
    expect(Object.hasOwn(controls.fields, "__proto__")).toBe(true);
  });
  it("exposes field bindings named by the declaration", () => {
    const controls = createFormControls({
      bodyFields: { photo: { required: true }, title: { required: true } },
      path: "/api/test",
    });
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo", type: "text" },
      title: { errorFor: "title", name: "title", type: "text" },
    });
  });

  it("rejects a missing form element instead of staying silent", () => {
    const controls = createFormControls({ path: "/api/test" });
    expect(() => controls.bind(null, { onError: vi.fn(), onSubmit: vi.fn() })).toThrow(
      "form controls bind() received no form element",
    );
  });

  it("has no fields without declaration metadata", () => {
    const controls = createFormControls({ path: "/api/test" });
    expect(controls.fields).toEqual({});
  });

  it("collects every entry for array fields and the first entry for scalar fields", async () => {
    const form = setupArrayForm();
    const controls = createFormControls({
      bodyFields: {
        tags: { array: true, required: true },
        title: { required: true },
      },
      path: "/api/test",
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
      bodyFields: {
        photo: { required: true },
        title: { required: true },
      },
      path: "/api/test",
    });
    controls.bind(form, { onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('"photo"');
  });

  it("does not warn for required fields supplied outside the form", () => {
    const form = setupArrayForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controls = createFormControls<{ items: string[]; title: string }>({
      bodyFields: {
        items: { array: true, required: true },
        title: { required: true },
      },
      path: "/api/test",
    });
    controls.bind(form, { externalFields: ["items"], onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not warn when every required field is present", () => {
    const form = setupArrayForm();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controls = createFormControls({
      bodyFields: { tags: { array: true }, title: { required: true } },
      path: "/api/test",
    });
    controls.bind(form, { onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).not.toHaveBeenCalled();
  });

  it("exposes the declared kind on each field binding", () => {
    const controls = createFormControls({
      bodyFields: {
        len: { kind: "coerce-number" },
        title: { kind: "string", required: true },
      },
      path: "/api/test",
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
      '<form action="/api/test" method="post"><input name="title" value="T"><button type="submit">Save</button>' +
      '<input type="submit" value="Send" disabled></form>';
    const form = formElement(),
      controls = createFormControls({
        bodyFields: { title: { required: true } },
        path: "/api/test",
      });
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
      '<form action="/api/test" method="post"><input name="title" value="" aria-describedby="hint"><p id="hint">Hint</p>' +
      '<p data-kamski-error-for="title"></p><p data-kamski-error-for="title"></p>' +
      '<input name="note" value="">' +
      '<p id="note-error" role="status" data-kamski-error-for="note"></p>' +
      '<button type="submit">Save</button></form>';
    const form = formElement(),
      controls = createFormControls({
        bodyFields: {
          note: { required: true },
          title: { required: true },
        },
        path: "/api/test",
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
