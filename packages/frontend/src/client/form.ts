import type { FileValue, FileValueBrand } from "@kamski-js/validation";
import { isValidationError, type ValidationIssue } from "./api-error.ts";
import type { ApiBodyField, ApiCallInput } from "./api-types.ts";

export type FormFieldValue<T> = T extends readonly (infer U)[]
  ? FormFieldValue<U>[]
  : T extends FileValue
    ? FileValueBrand extends keyof T
      ? File
      : string
    : string;

export type FormValuesOf<E> =
  ApiCallInput<E> extends { body: infer B }
    ? B extends FileValue
      ? Record<string, never>
      : B extends readonly unknown[]
        ? Record<string, never>
        : B extends object
          ? { [K in keyof B]: FormFieldValue<B[K]> }
          : Record<string, never>
    : Record<string, never>;

function displayFieldOf(issue: ValidationIssue): string {
  if (issue.path[0] === "body" && issue.path.length > 1) {
    return String(issue.path[1]);
  }
  const last = issue.path.at(-1);
  return last === undefined ? "" : String(last);
}

export interface FormFieldBinding<
  Type extends "date" | "email" | "text" = "date" | "email" | "text",
> {
  readonly name: string;
  readonly errorFor: string;
  readonly kind?: string;
  readonly type: Type;
}

export type FormFields<Values> = Readonly<Record<keyof Values & string, FormFieldBinding>>;

export interface FormBindOptions<Values> {
  onSubmit(values: Values): Promise<void> | void;
  onError(error: unknown): void;
  onSuccess?(): void;
  externalFields?: readonly (keyof Values & string)[];
}

export interface FormControls<Values> {
  readonly fields: FormFields<Values>;
  bind(form: HTMLFormElement | null, options: FormBindOptions<Values>): () => void;
}

type CollectedValues = Record<string, FormDataEntryValue | FormDataEntryValue[]>;

function collectFormValues(
  form: HTMLFormElement,
  arrayFields?: ReadonlySet<string>,
  blankOmittedFields?: ReadonlySet<string>,
): CollectedValues {
  const values: CollectedValues = Object.create(null) as CollectedValues;
  for (const [name, value] of new FormData(form).entries()) {
    if (blankOmittedFields?.has(name) !== true || value !== "") {
      if (arrayFields?.has(name) === true) {
        const existing = values[name];
        if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          values[name] = [value];
        }
      } else if (!Object.hasOwn(values, name)) {
        values[name] = value;
      }
    }
  }
  return values;
}

let nextErrorElementId = 0;

function wireErrorElements(form: HTMLFormElement): Map<string, string[]> {
  const byField = new Map<string, string[]>();
  for (const el of form.querySelectorAll<HTMLElement>("[data-kamski-error-for]")) {
    const field = String(el.dataset.kamskiErrorFor);
    if (el.id === "") {
      nextErrorElementId += 1;
      el.id = `kamski-error-${field}-${nextErrorElementId}`;
    }
    if (!el.hasAttribute("role")) {
      el.setAttribute("role", "alert");
    }
    const existing = byField.get(field);
    if (existing === undefined) {
      byField.set(field, [el.id]);
    } else {
      existing.push(el.id);
    }
  }
  return byField;
}

function controlsNamed(form: HTMLFormElement, field: string): Element[] {
  return [...form.querySelectorAll("[name]")].filter((el) => el.getAttribute("name") === field);
}

function updateDescribedBy(el: Element, ids: readonly string[], add: boolean): void {
  const tokens = (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/u)
    .filter((token) => token !== "" && !ids.includes(token));
  if (add) {
    tokens.push(...ids);
  }
  if (tokens.length === 0) {
    el.removeAttribute("aria-describedby");
  } else {
    el.setAttribute("aria-describedby", tokens.join(" "));
  }
}

function errorSummary(form: HTMLFormElement): HTMLElement | null {
  return form.querySelector<HTMLElement>("[data-kamski-error-summary]");
}

function clearValidationErrors(
  form: HTMLFormElement,
  errorIdsByField: Map<string, string[]>,
): void {
  for (const el of form.querySelectorAll("[data-kamski-error-for]")) {
    el.textContent = "";
  }
  const summary = errorSummary(form);
  if (summary !== null) {
    summary.textContent = "";
  }
  for (const el of form.querySelectorAll("[aria-invalid]")) {
    el.removeAttribute("aria-invalid");
  }
  for (const [field, ids] of errorIdsByField) {
    for (const el of controlsNamed(form, field)) {
      updateDescribedBy(el, ids, false);
    }
  }
}

function showValidationErrors(
  form: HTMLFormElement,
  issues: readonly ValidationIssue[],
  errorIdsByField: Map<string, string[]>,
): void {
  const byField = new Map<string, string[]>();
  for (const issue of issues) {
    const field = displayFieldOf(issue),
      existing = byField.get(field);
    if (existing === undefined) {
      byField.set(field, [issue.message]);
    } else {
      existing.push(issue.message);
    }
  }
  const undisplayed: [string, string[]][] = [];
  for (const [field, messages] of byField) {
    let displayed = false;
    for (const el of form.querySelectorAll<HTMLElement>("[data-kamski-error-for]")) {
      if (el.dataset.kamskiErrorFor === field) {
        el.textContent = messages.join(" ");
        displayed = true;
      }
    }
    for (const el of controlsNamed(form, field)) {
      el.setAttribute("aria-invalid", "true");
      updateDescribedBy(el, errorIdsByField.get(field) ?? [], true);
    }
    if (!displayed) {
      undisplayed.push([field, messages]);
    }
  }
  if (undisplayed.length > 0) {
    const list = undisplayed.map(([field]) => `"${field}"`).join(", "),
      details = undisplayed
        .map(([field, messages]) => `${field}: ${messages.join(" ")}`)
        .join("; ");
    console.warn(
      `kamski: the form has no error display element for field(s) ${list} declared by the endpoint; their validation error(s) cannot be shown: ${details}`,
    );
  }
  const summary = errorSummary(form);
  if (summary !== null) {
    summary.textContent = [...byField.values()].flat().join(" ");
  }
  const invalid = [...form.querySelectorAll<HTMLElement>("[aria-invalid]")];
  invalid[0]?.focus();
}

function warnMissingRequiredFields(
  form: HTMLFormElement,
  bodyFields: Record<string, ApiBodyField>,
  externalFields: readonly string[] | undefined,
): void {
  const missing: string[] = [];
  for (const [name, field] of Object.entries(bodyFields)) {
    if (
      field.required === true &&
      externalFields?.includes(name) !== true &&
      form.elements.namedItem(name) === null
    ) {
      missing.push(name);
    }
  }
  if (missing.length > 0) {
    const list = missing.map((name) => `"${name}"`).join(", ");
    console.warn(
      `kamski: the form does not provide required field(s) ${list} declared by the endpoint; their submitted values will be undefined unless they are supplied outside the form`,
    );
  }
}

function fieldNamesWhere(
  bodyFields: Record<string, ApiBodyField> | undefined,
  include: (field: ApiBodyField) => boolean,
): ReadonlySet<string> | undefined {
  if (bodyFields === undefined) {
    return undefined;
  }
  const names = new Set<string>();
  for (const [name, field] of Object.entries(bodyFields)) {
    if (include(field)) {
      names.add(name);
    }
  }
  return names;
}

function attachForm<Values>(
  form: HTMLFormElement | null,
  options: FormBindOptions<Values>,
  bodyFields?: Record<string, ApiBodyField>,
): () => void {
  if (form === null) {
    throw new TypeError(
      "form controls bind() received no form element: pass the rendered form element, for example formRef.current inside useEffect",
    );
  }
  if (bodyFields !== undefined) {
    warnMissingRequiredFields(form, bodyFields, options.externalFields);
  }
  const arrayFields = fieldNamesWhere(bodyFields, (field) => field.array === true),
    blankOmittedFields = fieldNamesWhere(
      bodyFields,
      (field) =>
        field.array !== true &&
        field.required !== true &&
        (field.kind === "coerce-number" || field.kind === "coerce-boolean"),
    );
  const errorIdsByField = wireErrorElements(form);
  const summaryAtBind = errorSummary(form);
  if (summaryAtBind !== null && !summaryAtBind.hasAttribute("role")) {
    summaryAtBind.setAttribute("role", "alert");
  }
  let pending = false;
  const run = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (pending) {
      return;
    }
    pending = true;
    form.setAttribute("aria-busy", "true");
    const focusedSubmit =
      document.activeElement instanceof HTMLElement &&
      form.contains(document.activeElement) &&
      document.activeElement.matches('button[type="submit"], input[type="submit"]')
        ? document.activeElement
        : null;
    const submitControls = [
        ...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
          'button[type="submit"], input[type="submit"]',
        ),
      ],
      disabledStates = submitControls.map((control) => control.disabled);
    for (const control of submitControls) {
      control.disabled = true;
    }
    clearValidationErrors(form, errorIdsByField);
    try {
      await options.onSubmit(
        collectFormValues(form, arrayFields, blankOmittedFields) as unknown as Values,
      );
    } catch (error) {
      if (isValidationError(error)) {
        showValidationErrors(form, error.issues, errorIdsByField);
      } else {
        const summary = errorSummary(form);
        if (summary !== null) {
          summary.textContent = error instanceof Error ? error.message : String(error);
          if (!summary.hasAttribute("tabindex")) {
            summary.setAttribute("tabindex", "-1");
          }
          summary.focus();
        }
        options.onError(error);
      }
      return;
    } finally {
      pending = false;
      form.removeAttribute("aria-busy");
      for (const [index, control] of submitControls.entries()) {
        control.disabled = Boolean(disabledStates[index]);
      }
      if (
        focusedSubmit !== null &&
        focusedSubmit.isConnected &&
        document.activeElement === document.body
      ) {
        focusedSubmit.focus();
      }
    }
    options.onSuccess?.();
  };
  const listener = (event: Event): void => {
    run(event).catch((error: unknown) => {
      console.error(error);
    });
  };
  form.addEventListener("submit", listener);
  return (): void => {
    form.removeEventListener("submit", listener);
  };
}

export function createFormControls<Values>(
  bodyFields: Record<string, ApiBodyField> | undefined,
): FormControls<Values> {
  const fields: Record<string, FormFieldBinding> = Object.create(null) as Record<
    string,
    FormFieldBinding
  >;
  if (bodyFields !== undefined) {
    for (const [name, field] of Object.entries(bodyFields)) {
      fields[name] = {
        errorFor: name,
        ...(field.kind === undefined ? {} : { kind: field.kind }),
        name,
        type: field.format === "email" || field.format === "date" ? field.format : "text",
      };
    }
  }
  return {
    bind: (form, options) => attachForm(form, options, bodyFields),
    fields: fields as FormFields<Values>,
  };
}
