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

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("form error summary and focus management", () => {
  it("announces a summary and focuses the first invalid control in document order", async () => {
    document.body.innerHTML =
      '<form action="/api/test" method="post"><div data-kamski-error-summary></div><input name="first" value="">' +
      '<p data-kamski-error-for="first"></p><input name="second" value="">' +
      '<p data-kamski-error-for="second"></p><button type="submit">Save</button></form>';
    const form = formElement();
    createFormControls({
      bodyFields: { first: { required: true }, second: { required: true } },
      path: "/api/test",
    }).bind(form, {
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
      '<form action="/api/test" method="post"><div data-kamski-error-summary role="status"></div><input name="title" value="T">' +
      '<button type="submit">Save</button></form>';
    const form = formElement();
    let attempt = 0;
    createFormControls({ bodyFields: { title: { required: true } }, path: "/api/test" }).bind(
      form,
      {
        onError: vi.fn(),
        onSubmit: () => {
          attempt += 1;
          if (attempt === 1) {
            const failure: unknown = "network is down";
            throw failure;
          }
        },
      },
    );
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
      '<form action="/api/test" method="post"><div data-kamski-error-summary tabindex="0"></div><input name="title" value="T">' +
      '<button type="submit">Save</button></form>';
    const form = formElement();
    createFormControls({ bodyFields: { title: { required: true } }, path: "/api/test" }).bind(
      form,
      {
        onError: vi.fn(),
        onSubmit: () => {
          throw new Error("down");
        },
      },
    );
    submitForm(form);
    await flush();
    expect(form.querySelector("[data-kamski-error-summary]")?.getAttribute("tabindex")).toBe("0");
  });

  it("restores focus to the submit button after a successful submit", async () => {
    document.body.innerHTML =
      '<form action="/api/test" method="post"><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    createFormControls({ bodyFields: { title: { required: true } }, path: "/api/test" }).bind(
      form,
      {
        onError: vi.fn(),
        onSubmit: () => {
          const input = form.querySelector<HTMLInputElement>('input[name="title"]');
          input?.focus();
          input?.blur();
        },
      },
    );
    button?.focus();
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(button);
  });

  it("leaves focus where the submit handler put it", async () => {
    document.body.innerHTML =
      '<form action="/api/test" method="post"><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]'),
      input = form.querySelector<HTMLInputElement>('input[name="title"]');
    createFormControls({ bodyFields: { title: { required: true } }, path: "/api/test" }).bind(
      form,
      {
        onError: vi.fn(),
        onSubmit: () => {
          input?.focus();
        },
      },
    );
    button?.focus();
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(input);
  });

  it("does not restore focus to a removed submit button", async () => {
    document.body.innerHTML =
      '<form action="/api/test" method="post"><input name="title" value="T"><button type="submit">Save</button></form>';
    const form = formElement(),
      button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    createFormControls({ bodyFields: { title: { required: true } }, path: "/api/test" }).bind(
      form,
      {
        onError: vi.fn(),
        onSubmit: () => {
          button?.remove();
        },
      },
    );
    submitForm(form);
    await flush();
    expect(document.activeElement).toBe(document.body);
  });
});
