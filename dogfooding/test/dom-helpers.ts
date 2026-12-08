import { render, type VNode } from "preact";
import { vi } from "vitest";
import { directSession, type TestApp } from "./helpers.ts";

export interface FetchJar {
  fetchStub(url: string, init?: RequestInit): Promise<Response>;
  cookie(): string;
  adoptCookie(cookie: string): void;
}

const CSRF_COOKIE_NAME = "kamski_csrf";

export function installFetch(app: TestApp): FetchJar {
  const jar = new Map<string, string>();
  const cookieHeader = (): string =>
    [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  const fetchStub = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    const request = new Request(new URL(url, "http://localhost"), { ...init, headers });
    const stored = cookieHeader();
    if (stored !== "" && !headers.has("cookie")) {
      request.headers.set("cookie", stored);
    }
    const response = await app.dispatch(request);
    for (const setCookie of response.headers.getSetCookie()) {
      const pair = setCookie.split(";")[0] as string,
        eq = pair.indexOf("="),
        name = pair.slice(0, eq),
        value = pair.slice(eq + 1);
      if (value === "" || /max-age=0/i.test(setCookie)) {
        jar.delete(name);
      } else {
        jar.set(name, value);
      }
      if (name === CSRF_COOKIE_NAME) {
        document.cookie = setCookie;
      }
    }
    return response;
  };
  vi.stubGlobal("fetch", fetchStub);
  return {
    adoptCookie: (value: string) => {
      const eq = value.indexOf("=");
      jar.set(value.slice(0, eq), value.slice(eq + 1));
    },
    cookie: cookieHeader,
    fetchStub,
  };
}

export function clearCookies(): void {
  document.cookie = `${CSRF_COOKIE_NAME}=; Max-Age=0; Path=/`;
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
  document.cookie = `${CSRF_COOKIE_NAME}=${csrf}; Path=/`;
}
