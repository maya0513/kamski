import type { FileValue, FileValueBrand } from "@kamski-js/backend";
import { ValidationError, type ValidationIssue } from "./api-error.ts";
import type { ApiBodyField, ApiCallInput } from "./api-types.ts";

export type FormValues = Record<string, FormDataEntryValue>;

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

export function validationIssuesByField(
  issues: readonly ValidationIssue[],
): Record<string, string[]> {
  const byField: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const issue of issues) {
    const field = issue.path.join("."),
      existing = byField[field];
    if (existing === undefined) {
      byField[field] = [issue.message];
    } else {
      existing.push(issue.message);
    }
  }
  return byField;
}

function displayFieldOf(issue: ValidationIssue): string {
  if (issue.path[0] === "body" && issue.path.length > 1) {
    return String(issue.path[1]);
  }
  const last = issue.path.at(-1);
  return last === undefined ? "" : String(last);
}

export interface FormFieldBinding {
  readonly name: string;
  readonly errorFor: string;
  readonly kind?: string;
}

export type FormFields<Values> = Readonly<Record<keyof Values & string, FormFieldBinding>>;

export interface BindFormOptions<Values = FormValues> {
  onSubmit(values: Values): Promise<void> | void;
  onError(error: unknown): void;
  onSuccess?(): void;
  externalFields?: readonly (keyof Values & string)[];
}

export interface FormControls<Values> {
  readonly fields: FormFields<Values>;
  bind(form: HTMLFormElement, options: BindFormOptions<Values>): () => void;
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

function clearValidationErrors(form: HTMLFormElement): void {
  for (const el of form.querySelectorAll("[data-kamski-error-for]")) {
    el.textContent = "";
  }
  for (const el of form.querySelectorAll("[aria-invalid]")) {
    el.removeAttribute("aria-invalid");
  }
}

function showValidationErrors(form: HTMLFormElement, issues: readonly ValidationIssue[]): void {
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
    for (const el of form.querySelectorAll("[name]")) {
      if (el.getAttribute("name") === field) {
        el.setAttribute("aria-invalid", "true");
      }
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

function bindFormInternal<Values>(
  form: HTMLFormElement,
  options: BindFormOptions<Values>,
  bodyFields?: Record<string, ApiBodyField>,
): () => void {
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
  const run = async (event: Event): Promise<void> => {
    event.preventDefault();
    clearValidationErrors(form);
    try {
      await options.onSubmit(
        collectFormValues(form, arrayFields, blankOmittedFields) as unknown as Values,
      );
    } catch (error) {
      if (error instanceof ValidationError) {
        showValidationErrors(form, error.issues);
      } else {
        options.onError(error);
      }
      return;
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

export function bindForm<Values = FormValues>(
  form: HTMLFormElement,
  options: BindFormOptions<Values>,
): () => void {
  return bindFormInternal(form, options);
}

export function createFormControls<Values>(
  bodyFields: Record<string, ApiBodyField> | undefined,
): FormControls<Values> {
  const fields: Record<string, FormFieldBinding> = {};
  if (bodyFields !== undefined) {
    for (const [name, field] of Object.entries(bodyFields)) {
      fields[name] = {
        errorFor: name,
        ...(field.kind === undefined ? {} : { kind: field.kind }),
        name,
      };
    }
  }
  return {
    bind: (form, options) => bindFormInternal(form, options, bodyFields),
    fields: fields as FormFields<Values>,
  };
}
