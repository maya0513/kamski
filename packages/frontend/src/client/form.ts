import { fireAndForget } from "../fire-and-forget.ts";
import { isValidationError } from "./api-error.ts";
import type { ApiBodyField } from "./api-routes.ts";
export { type ApiBodyField as FormFieldDeclaration } from "./api-routes.ts";
import type { FormFieldType } from "./api-types.ts";
export type { FormFieldType, FormFieldTypesOf, FormParamsOf, FormValuesOf } from "./api-types.ts";
import { formAttrs, type FormAttrsOf, type FormTarget } from "./form-attrs.ts";
export type { FormAttrs, FormAttrsOf, FormTarget } from "./form-attrs.ts";

export interface FormFieldBinding<Type extends FormFieldType = FormFieldType> {
  errorFor: string;
  kind?: string;
  name: string;
  type: Type;
}

export interface FormBindOptions<Values> {
  externalFields?: readonly string[] | undefined;
  onError(error: unknown): void;
  onSubmit(values: Values): unknown;
  onSuccess?: (() => void) | undefined;
}

export interface FormControls<
  Values = Record<string, FormDataEntryValue>,
  Types = Record<string, FormFieldType>,
  Params = never,
> {
  attrs: FormAttrsOf<Params>;
  bind(form: HTMLFormElement | null, options: FormBindOptions<Values>): () => void;
  fields: {
    [K in keyof Values]-?: FormFieldBinding<
      K extends keyof Types
        ? Types[K] extends FormFieldType
          ? Types[K]
          : FormFieldType
        : FormFieldType
    >;
  };
}

let errorSequence = 0;

function fieldType(declaration: ApiBodyField): FormFieldBinding["type"] {
  if (declaration.format === "email") {
    return "email";
  }
  if (declaration.format === "date") {
    return "date";
  }
  if (declaration.kind === "file") {
    return "file";
  }
  return "text";
}

interface BindState<Values> {
  declarations: Record<string, ApiBodyField> | undefined;
  errorElements: HTMLElement[];
  form: HTMLFormElement;
  options: FormBindOptions<Values>;
  pending: boolean;
  summary: HTMLElement | null;
}

function warnMissingFields<Values>(
  declarations: Record<string, ApiBodyField> | undefined,
  form: HTMLFormElement,
  options: FormBindOptions<Values>,
): void {
  const external = new Set(options.externalFields),
    missing = Object.entries(declarations ?? {})
      .filter(
        ([name, declaration]) =>
          declaration.required === true &&
          !external.has(name) &&
          form.querySelector(`[name="${name}"]`) === null,
      )
      .map(([name]) => name);
  if (missing.length > 0) {
    console.warn(
      `kamski: the form does not provide required field(s) ${missing
        .map((name) => `"${name}"`)
        .join(
          ", ",
        )} declared by the endpoint; their submitted values will be undefined unless they are supplied outside the form`,
    );
  }
}

function prepareErrorElements(form: HTMLFormElement): HTMLElement[] {
  const errorElements = [...form.querySelectorAll<HTMLElement>("[data-kamski-error-for]")];
  for (const element of errorElements) {
    if (element.id === "") {
      errorSequence += 1;
      element.id = `kamski-error-${element.dataset.kamskiErrorFor}-${errorSequence}`;
    }
    if (!element.hasAttribute("role")) {
      element.setAttribute("role", "alert");
    }
  }
  return errorElements;
}

function clearErrors<Values>(state: BindState<Values>): void {
  for (const element of state.errorElements) {
    element.textContent = "";
  }
  if (state.summary !== null) {
    state.summary.textContent = "";
  }
  for (const control of state.form.querySelectorAll<HTMLElement>("[name]")) {
    control.removeAttribute("aria-invalid");
    const describedBy = control.dataset.kamskiDescribedBy;
    if (describedBy === undefined || describedBy === "") {
      control.removeAttribute("aria-describedby");
    } else {
      control.setAttribute("aria-describedby", describedBy);
    }
  }
}

function collectValues<Values>(state: BindState<Values>): Record<string, unknown> {
  const data = new FormData(state.form),
    values: Record<string, unknown> = {},
    names = new Set<string>();
  for (const name of data.keys()) {
    names.add(name);
  }
  for (const name of names) {
    const declaration = state.declarations?.[name],
      entries = data.getAll(name);
    if (declaration?.array === true) {
      values[name] = entries;
    } else {
      const [value] = entries;
      const omitEmpty =
        value === "" &&
        declaration !== undefined &&
        declaration.required !== true &&
        (declaration.kind === "coerce-number" || declaration.kind === "coerce-boolean");
      if (!omitEmpty) {
        values[name] = value;
      }
    }
  }
  return values;
}

function issueField(path: readonly (string | number)[]): string {
  if (path[0] === "body" && typeof path[1] === "string") {
    return path[1];
  }
  if (path.length === 0) {
    return "";
  }
  return String(path.at(-1));
}

function groupIssues(
  issues: readonly { message: string; path: readonly (string | number)[] }[],
): Map<string, string[]> {
  const byField = new Map<string, string[]>();
  for (const issue of issues) {
    const field = issueField(issue.path),
      messages = byField.get(field) ?? [];
    messages.push(issue.message);
    byField.set(field, messages);
  }
  return byField;
}

function showFieldErrors<Values>(
  state: BindState<Values>,
  field: string,
  messages: string[],
): boolean {
  const elements = state.errorElements.filter(
      (element) => element.dataset.kamskiErrorFor === field,
    ),
    controls = [...state.form.querySelectorAll<HTMLElement>(`[name="${field}"]`)];
  for (const element of elements) {
    element.textContent = messages.join(" ");
  }
  for (const control of controls) {
    control.setAttribute("aria-invalid", "true");
    if (elements.length > 0) {
      control.dataset.kamskiDescribedBy ??= control.getAttribute("aria-describedby") ?? "";
      const base = control.dataset.kamskiDescribedBy,
        ids = elements.map((element) => element.id).join(" ");
      control.setAttribute("aria-describedby", base === "" ? ids : `${base} ${ids}`);
    }
  }
  return elements.length > 0;
}

function warnUndisplayed(undisplayed: { field: string; message: string }[]): void {
  if (undisplayed.length === 0) {
    return;
  }
  const fieldList = [...new Set(undisplayed.map((entry) => entry.field))]
      .map((field) => `"${field}"`)
      .join(", "),
    grouped = new Map<string, string[]>();
  for (const entry of undisplayed) {
    const messages = grouped.get(entry.field) ?? [];
    messages.push(entry.message);
    grouped.set(entry.field, messages);
  }
  console.warn(
    `kamski: the form has no error display element for field(s) ${fieldList} declared by the endpoint; their validation error(s) cannot be shown: ${[
      ...grouped,
    ]
      .map(([field, messages]) =>
        field === "" ? messages.join(" ") : `${field}: ${messages.join(" ")}`,
      )
      .join("; ")}`,
  );
}

function showValidation<Values>(state: BindState<Values>, error: unknown): boolean {
  if (!isValidationError(error)) {
    return false;
  }
  const undisplayed: { field: string; message: string }[] = [];
  for (const [field, messages] of groupIssues(error.issues)) {
    if (!showFieldErrors(state, field, messages)) {
      for (const message of messages) {
        undisplayed.push({ field, message });
      }
    }
  }
  if (state.summary !== null) {
    state.summary.textContent = error.issues.map((issue) => issue.message).join(" ");
  }
  warnUndisplayed(undisplayed);
  const firstInvalid = [...state.form.querySelectorAll<HTMLElement>("[name]")].find(
    (control) => control.getAttribute("aria-invalid") === "true",
  );
  firstInvalid?.focus();
  return true;
}

function showSubmitError<Values>(state: BindState<Values>, error: unknown): void {
  if (showValidation(state, error)) {
    return;
  }
  if (state.summary !== null) {
    state.summary.textContent = error instanceof Error ? error.message : String(error);
    if (!state.summary.hasAttribute("tabindex")) {
      state.summary.setAttribute("tabindex", "-1");
    }
    state.summary.focus();
  }
  try {
    state.options.onError(error);
  } catch (handlerError) {
    console.error(handlerError);
  }
}

async function runSubmit<Values>(args: {
  active: Element | null;
  state: BindState<Values>;
  submitControls: { control: HTMLButtonElement | HTMLInputElement; wasDisabled: boolean }[];
}): Promise<void> {
  const { active, state, submitControls } = args;
  let succeeded = false;
  try {
    await state.options.onSubmit(collectValues(state) as Values);
    succeeded = true;
    state.options.onSuccess?.();
  } catch (error) {
    showSubmitError(state, error);
  } finally {
    state.pending = false;
    state.form.removeAttribute("aria-busy");
    for (const { control, wasDisabled } of submitControls) {
      control.disabled = wasDisabled;
    }
    if (
      succeeded &&
      active instanceof HTMLElement &&
      active.isConnected &&
      (document.activeElement === document.body || document.activeElement === null)
    ) {
      active.focus();
    }
  }
}

function submitForm<Values>(state: BindState<Values>, event: Event): void {
  event.preventDefault();
  if (state.pending) {
    return;
  }
  state.pending = true;
  clearErrors(state);
  const active = document.activeElement,
    submitControls = [
      ...state.form.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
        'button[type="submit"], input[type="submit"]',
      ),
    ].map((control) => ({ control, wasDisabled: control.disabled }));
  state.form.setAttribute("aria-busy", "true");
  for (const { control } of submitControls) {
    control.disabled = true;
  }
  fireAndForget(runSubmit({ active, state, submitControls }));
}

function warnMissingAttrs(target: FormTarget, form: HTMLFormElement): void {
  const method = (form.getAttribute("method") ?? "").toLowerCase(),
    action = form.getAttribute("action") ?? "",
    enctype = (form.getAttribute("enctype") ?? "").toLowerCase();
  if (
    method !== "post" ||
    action === "" ||
    (target.multipart === true && enctype !== "multipart/form-data")
  ) {
    console.warn(
      "kamski: the form does not carry the generated form attributes; spread attrs from the form controls onto the form element (attrs(params) for an endpoint with path params) so a submit without JavaScript posts to the endpoint instead of putting field values in the URL",
    );
  }
}

function bindForm<Values>(
  target: FormTarget,
  form: HTMLFormElement | null,
  options: FormBindOptions<Values>,
): () => void {
  if (form === null) {
    throw new TypeError("form controls bind() received no form element");
  }
  warnMissingAttrs(target, form);
  warnMissingFields(target.bodyFields, form, options);
  const summary = form.querySelector<HTMLElement>("[data-kamski-error-summary]");
  if (summary?.hasAttribute("role") === false) {
    summary.setAttribute("role", "alert");
  }
  const state: BindState<Values> = {
    declarations: target.bodyFields,
    errorElements: prepareErrorElements(form),
    form,
    options,
    pending: false,
    summary,
  };
  for (const control of form.querySelectorAll<HTMLElement>("[name]")) {
    control.dataset.kamskiDescribedBy = control.getAttribute("aria-describedby") ?? "";
  }
  const onSubmit = (event: Event): void => {
    submitForm(state, event);
  };
  form.addEventListener("submit", onSubmit);
  return () => {
    form.removeEventListener("submit", onSubmit);
  };
}

export function createFormControls<
  Values = Record<string, FormDataEntryValue>,
  Types = Record<string, FormFieldType>,
  Params = never,
>(target: FormTarget): FormControls<Values, Types, Params> {
  const fields: Record<string, FormFieldBinding> = {};
  for (const [name, declaration] of Object.entries(target.bodyFields ?? {})) {
    Object.defineProperty(fields, name, {
      configurable: true,
      enumerable: true,
      value: {
        errorFor: name,
        ...(declaration.kind === undefined ? {} : { kind: declaration.kind }),
        name,
        type: fieldType(declaration),
      },
      writable: true,
    });
  }
  return {
    attrs: formAttrs<Params>(target),
    bind(form, options): () => void {
      return bindForm(target, form, options);
    },
    fields: fields as FormControls<Values, Types, Params>["fields"],
  };
}
