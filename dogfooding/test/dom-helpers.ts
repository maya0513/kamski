import { render, type VNode } from "preact";
import { vi } from "vitest";
import { readSetCookie, directSession, type TestApp } from "./helpers.ts";

export interface FetchJar {
  fetchStub(url: string, init?: RequestInit): Promise<Response>;
  cookie(): string;
  adoptCookie(cookie: string): void;
}

export function installFetch(app: TestApp): FetchJar {
  let cookie = "";
  const fetchStub = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const request = new Request(new URL(url, "http://localhost"), { ...init, headers });
    if (cookie !== "" && !headers.has("cookie")) {
      request.headers.set("cookie", cookie);
    }
    const response = await app.dispatch(request);
    const setCookie = readSetCookie(response);
    if (setCookie !== null) {
      cookie = setCookie.split(";")[0] as string;
    }
    return response;
  };
  vi.stubGlobal("fetch", fetchStub);
  return {
    adoptCookie: (value: string) => {
      cookie = value;
    },
    cookie: () => cookie,
    fetchStub,
  };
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

export function submitForm(container: HTMLElement): void {
  const form = container.querySelector("form");
  if (form === null) {
    throw new Error("no form in container");
  }
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

export function fieldError(container: HTMLElement, field: string): string {
  const el = container.querySelector(`[data-kamski-error-for="${field}"]`);
  if (el === null) {
    throw new Error(`no error element for ${field}`);
  }
  return el.textContent ?? "";
}

export async function seedSignedInState(jar: FetchJar, app: TestApp, email: string): Promise<void> {
  const { cookie, csrf } = await directSession(app, email);
  jar.adoptCookie(cookie);
  sessionStorage.setItem("saurus-csrf", csrf);
}
