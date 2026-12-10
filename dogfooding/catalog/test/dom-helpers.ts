import { mirrorCsrfCookie } from "@kamski-js/frontend/testing";
import { render, type VNode } from "preact";
import { vi } from "vitest";
import type { TestApp } from "./helpers.ts";

export function installFetch(app: TestApp): void {
  vi.stubGlobal("fetch", mirrorCsrfCookie(app.client.fetch));
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

export interface Mounted {
  container: HTMLElement;
  unmount(): void;
}

export function mount(node: VNode): Mounted {
  const container = document.createElement("div");
  document.body.append(container);
  render(node, container);
  return {
    container,
    unmount: () => {
      render(null, container);
      container.remove();
    },
  };
}

export function setValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export function setChecked(input: HTMLInputElement, checked: boolean): void {
  input.checked = checked;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export function submitForm(container: HTMLElement): void {
  const form = container.querySelector("form");
  if (form === null) {
    throw new Error("no form in container");
  }
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

export function byLabel(container: HTMLElement, label: string): HTMLInputElement {
  const el = container.querySelector(`input[aria-label="${label}"]`);
  if (el === null) {
    throw new Error(`no input labelled ${label}`);
  }
  return el as HTMLInputElement;
}
