import type { FormValues } from "@kamski-js/frontend/client";

export function textValue(values: FormValues, name: string): string {
  const value = values[name];
  return typeof value === "string" ? value : "";
}

export function entryValue(values: FormValues, name: string): FormDataEntryValue {
  return values[name] ?? "";
}
