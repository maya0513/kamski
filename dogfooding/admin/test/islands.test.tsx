// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminActions } from "../islands/AdminActions.tsx";
import { LoginForm } from "../islands/LoginForm.tsx";
import {
  clearCookies,
  fieldError,
  flush,
  installFetch,
  mount,
  seedSignedInState,
  setValue,
  submitForm,
} from "./dom-helpers.ts";
import { makeApp } from "./test-helpers.ts";

beforeEach(() => {
  clearCookies();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  for (const button of container.querySelectorAll("button")) {
    if (button.textContent?.trim() === text) {
      return button;
    }
  }
  throw new Error(`no button with text ${text}`);
}

function loginInputs(container: HTMLElement): {
  email: HTMLInputElement;
  password: HTMLInputElement;
} {
  const email = container.querySelector<HTMLInputElement>('input[name="email"]');
  const password = container.querySelector<HTMLInputElement>('input[name="password"]');
  if (email === null || password === null) {
    throw new Error("login form missing");
  }
  return { email, password };
}

describe("LoginForm island", () => {
  it("signs in and receives the CSRF token cookie", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    const { email, password } = loginInputs(container);
    setValue(email, "admin@console.example");
    setValue(password, "harbor-light");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed in as Alex Morgan (admin).");
    });
    expect(readCsrfToken("__Host-kamski_csrf")).not.toBeNull();
  });

  it("returns to the next path after signing in", async () => {
    const app = makeApp();
    installFetch(app);
    globalThis.history.pushState(null, "", "/login?next=%2Fadmin");
    const assign = vi.fn();
    const original = globalThis.location;
    vi.stubGlobal("location", {
      assign,
      href: original.href,
      origin: original.origin,
      pathname: "/login",
      search: "?next=%2Fadmin",
    });
    try {
      const { container } = mount(<LoginForm next="/admin" />);
      await flush();
      const { email, password } = loginInputs(container);
      setValue(email, "admin@console.example");
      setValue(password, "harbor-light");
      submitForm(container);
      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith("/admin");
      });
    } finally {
      vi.unstubAllGlobals();
      globalThis.history.pushState(null, "", "/login");
    }
  });

  it("signs out when a session exists", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "admin@console.example");
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed out.");
    });
    expect(readCsrfToken("__Host-kamski_csrf")).toBeNull();
  });

  it("reports bad credentials", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    const { email, password } = loginInputs(container);
    setValue(email, "admin@console.example");
    setValue(password, "wrong");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Sign in failed.");
    });
  });

  it("shows per-field errors for invalid input", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    submitForm(container);
    await flush();
    expect(fieldError(container, "email")).not.toBe("");
    expect(fieldError(container, "password")).not.toBe("");
  });

  it("still clears the local token when sign out fails on the server", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "admin@console.example");
    const failingFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes("/api/logout")) {
        return new Response("nope", { status: 500 });
      }
      return jar.fetchStub(url, init);
    };
    vi.stubGlobal("fetch", failingFetch);
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await flush();
    expect(container.textContent).toContain("Sign out failed on the server");
    expect(readCsrfToken("__Host-kamski_csrf")).toBeNull();
  });
});

describe("AdminActions island", () => {
  it("invalidates the console-status tag as an admin", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "admin@console.example");
    const { container } = mount(<AdminActions />);
    await flush();
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain('Cache tag "console-status" invalidated.');
  });

  it("uses the edited tag value and reports failures for members", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "member@console.example");
    const { container } = mount(<AdminActions />);
    await flush();
    const tag = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (tag === null) {
      throw new Error("tag input missing");
    }
    setValue(tag, "records");
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain("Invalidation failed.");
  });
});
