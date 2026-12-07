import { ValidationError, type ValidationIssue } from "./api-client.ts";

export type FormValues = Record<string, FormDataEntryValue>;

export function validationIssuesByField(
  issues: readonly ValidationIssue[],
): Record<string, string[]> {
  const byField: Record<string, string[]> = {};
  for (const issue of issues) {
    const last = issue.path.at(-1),
      field = last === undefined ? "" : String(last),
      existing = byField[field];
    if (existing === undefined) {
      byField[field] = [issue.message];
    } else {
      existing.push(issue.message);
    }
  }
  return byField;
}

function collectFormValues(form: HTMLFormElement): FormValues {
  const values: FormValues = {};
  for (const [name, value] of new FormData(form).entries()) {
    if (!Object.hasOwn(values, name)) {
      values[name] = value;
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
  const byField = validationIssuesByField(issues);
  for (const [field, messages] of Object.entries(byField)) {
    for (const el of form.querySelectorAll<HTMLElement>("[data-kamski-error-for]")) {
      if (el.dataset.kamskiErrorFor === field) {
        el.textContent = messages.join(" ");
      }
    }
    for (const el of form.querySelectorAll("[name]")) {
      if (el.getAttribute("name") === field) {
        el.setAttribute("aria-invalid", "true");
      }
    }
  }
}

export interface BindFormOptions {
  onSubmit(values: FormValues): Promise<void> | void;
  onError(error: unknown): void;
  onSuccess?(): void;
}

export function bindForm(form: HTMLFormElement, options: BindFormOptions): () => void {
  const run = async (event: Event): Promise<void> => {
    event.preventDefault();
    clearValidationErrors(form);
    try {
      await options.onSubmit(collectFormValues(form));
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
