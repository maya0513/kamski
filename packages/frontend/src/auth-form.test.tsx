// @vitest-environment happy-dom
import { h, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { clearCsrfToken, readCsrfToken } from "./client/api-client.ts";
import { createApiError, isUnauthorized } from "./client/api-error.ts";
import { useSignInForm } from "./client/auth.ts";
import { createFormControls } from "./client/form.ts";
import { pageMessageText } from "./client/page-messages.ts";
import { mirrorCsrfCookie } from "./testing.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";

function mount(node: Parameters<typeof render>[0]): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  render(node, container);
  return container;
}

function submit(container: HTMLElement): void {
  container
    .querySelector("form")
    ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  clearCsrfToken();
  vi.restoreAllMocks();
});

describe("isUnauthorized", () => {
  it("narrows only the framework unauthorized response", () => {
    const unauthorized = createApiError(401, { error: "unauthorized" });
    expect(isUnauthorized(unauthorized)).toBe(true);
    if (isUnauthorized(unauthorized)) {
      expect(unauthorized.status).toBe(401);
      expect(unauthorized.body.error).toBe("unauthorized");
    }
    expect(isUnauthorized(createApiError(401, { error: "invalid_credentials" }))).toBe(false);
    expect(isUnauthorized(createApiError(403, { error: "unauthorized" }))).toBe(false);
    expect(isUnauthorized(createApiError(401, "unauthorized"))).toBe(false);
    expect(isUnauthorized(createApiError(401, null))).toBe(false);
    expect(isUnauthorized(new Error("offline"))).toBe(false);
  });
});

describe("pageMessageText", () => {
  it("reads the locale, then the default locale, then the standard text", () => {
    const messages = {
      defaultLocale: "en",
      messages: {
        en: { loading: "Please wait", retry: "Try again" },
        ja: { loading: "読み込み中" },
      },
    };
    expect(pageMessageText(messages, "ja", "loading")).toBe("読み込み中");
    expect(pageMessageText(messages, "ja", "retry")).toBe("Try again");
    expect(pageMessageText(messages, "ja", "notFound")).toBe("Not found.");
    expect(pageMessageText(messages, "fr", "loading")).toBe("Please wait");
    expect(pageMessageText(undefined, "ja", "loadFailed")).toBe("This page could not be loaded.");
  });
});

describe("useSignInForm", () => {
  it("signs in, returns to the next path, and signs out once", async () => {
    const form = createFormControls<{ email: string; password: string }>({
        bodyFields: {
          email: { required: true },
          password: { required: true },
        },
        path: "/api/test",
      }),
      signIn = vi.fn(async () => ({ name: "Mina" })),
      signOut = vi.fn(async () => ({ ok: true })),
      navigateEvents: { replace: boolean; url: string }[] = [],
      listener = (event: Event): void => {
        navigateEvents.push((event as CustomEvent<{ replace: boolean; url: string }>).detail);
        event.preventDefault();
      };
    globalThis.addEventListener("kamski:navigate", listener);
    function Login() {
      const state = useSignInForm(form, signIn, {
        messages: { signedIn: (output) => `Signed in as ${output.name}.` },
        next: "/account",
        replace: true,
        signOut,
      });
      return (
        <section>
          <form {...state.attrs} ref={state.formRef}>
            <input name={state.fields.email.name} value="mina@example.com" />
            <input name={state.fields.password.name} type="password" value="secret" />
            <button type="submit">Sign in</button>
          </form>
          <p role="status">{state.message}</p>
          {state.signedIn ? (
            <button
              disabled={state.signingOut}
              onClick={() => {
                state.signOut().catch(() => undefined);
                state.signOut().catch(() => undefined);
              }}
              type="button"
            >
              Sign out
            </button>
          ) : null}
        </section>
      );
    }
    try {
      const container = mount(h(Login, null));
      await flush(2);
      submit(container);
      await flush(2);
      expect(signIn).toHaveBeenCalledWith({
        email: "mina@example.com",
        password: "secret",
      });
      expect(container.textContent).toContain("Signed in as Mina.");
      expect(navigateEvents).toEqual([{ replace: true, url: "/account" }]);
      container.querySelector<HTMLButtonElement>("button[type='button']")?.click();
      await flush(2);
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("Signed out.");
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });

  it("reports sign-in and sign-out failures and clears the local token", async () => {
    await mirrorCsrfCookie(async () => {
      const response = new Response("ok");
      response.headers.append("set-cookie", "kamski_csrf=token; Path=/");
      return response;
    })("http://localhost/api/login");
    const form = createFormControls<{ email: string }>({
      bodyFields: { email: { required: true } },
      path: "/api/test",
    });
    function Login() {
      const state = useSignInForm(
        form,
        async () => {
          throw new Error("bad credentials");
        },
        {
          messages: {
            signedIn: () => "Signed in.",
            signInFailed: () => "That sign-in failed.",
          },
          signOut: async () => {
            throw new Error("offline");
          },
        },
      );
      return (
        <section>
          <form {...state.attrs} ref={state.formRef}>
            <input name={state.fields.email.name} value="mina@example.com" />
            <button type="submit">Sign in</button>
          </form>
          <p role="status">{state.message}</p>
          {state.signedIn ? (
            <button
              onClick={() => {
                state.signOut().catch(() => undefined);
              }}
              type="button"
            >
              Sign out
            </button>
          ) : null}
        </section>
      );
    }
    const container = mount(h(Login, null));
    await flush(2);
    expect(container.textContent).toContain("Sign out");
    submit(container);
    await flush(2);
    expect(container.textContent).toContain("That sign-in failed.");
    container.querySelector<HTMLButtonElement>("button[type='button']")?.click();
    await flush(2);
    expect(container.textContent).toContain("local token was cleared");
    expect(readCsrfToken()).toBeNull();
  });
});

describe("useSignInForm failures", () => {
  it("pushes the safe next path when replace is not declared", async () => {
    const form = createFormControls<{ email: string }>({
        bodyFields: { email: { required: true } },
        path: "/api/test",
      }),
      navigateEvents: { replace: boolean; url: string }[] = [],
      listener = (event: Event): void => {
        navigateEvents.push((event as CustomEvent<{ replace: boolean; url: string }>).detail);
        event.preventDefault();
      };
    globalThis.addEventListener("kamski:navigate", listener);
    function Login() {
      const state = useSignInForm(form, async () => ({ name: "Mina" }), {
        messages: { signedIn: (output) => `Signed in as ${output.name}.` },
        next: "/account",
      });
      return (
        <form {...state.attrs} ref={state.formRef}>
          <input name={state.fields.email.name} value="mina@example.com" />
          <button type="submit">Sign in</button>
        </form>
      );
    }
    try {
      const container = mount(h(Login, null));
      await flush(2);
      submit(container);
      await flush(2);
      expect(navigateEvents).toEqual([{ replace: false, url: "/account" }]);
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });

  it("stays on the page after sign-in when the next path is unsafe", async () => {
    const form = createFormControls<{ email: string }>({
        bodyFields: { email: { required: true } },
        path: "/api/test",
      }),
      navigateEvents: { replace: boolean; url: string }[] = [],
      listener = (event: Event): void => {
        navigateEvents.push((event as CustomEvent<{ replace: boolean; url: string }>).detail);
        event.preventDefault();
      };
    globalThis.addEventListener("kamski:navigate", listener);
    function Login() {
      const state = useSignInForm(form, async () => ({ name: "Mina" }), {
        messages: { signedIn: (output) => `Signed in as ${output.name}.` },
        next: "https://evil.example/account",
      });
      return (
        <section>
          <form {...state.attrs} ref={state.formRef}>
            <input name={state.fields.email.name} value="mina@example.com" />
            <button type="submit">Sign in</button>
          </form>
          <p role="status">{state.message}</p>
        </section>
      );
    }
    try {
      const container = mount(h(Login, null));
      await flush(2);
      submit(container);
      await flush(2);
      expect(container.textContent).toContain("Signed in as Mina.");
      expect(navigateEvents).toEqual([]);
    } finally {
      globalThis.removeEventListener("kamski:navigate", listener);
    }
  });

  it("uses the standard failure message and stays without a sign-out action", async () => {
    const form = createFormControls<{ email: string }>({
      bodyFields: { email: { required: true } },
      path: "/api/test",
    });
    function Login() {
      const state = useSignInForm(
        form,
        async () => {
          throw new Error("bad credentials");
        },
        {
          messages: { signedIn: () => "Signed in." },
          next: "https://evil.example/account",
        },
      );
      return (
        <section>
          <form {...state.attrs} ref={state.formRef}>
            <input name={state.fields.email.name} value="mina@example.com" />
            <button type="submit">Sign in</button>
          </form>
          <p role="status">{state.message}</p>
          <button
            onClick={() => {
              state.signOut().catch(() => undefined);
            }}
            type="button"
          >
            Sign out
          </button>
        </section>
      );
    }
    const container = mount(h(Login, null));
    await flush(2);
    container.querySelector<HTMLButtonElement>("button[type='button']")?.click();
    await flush(2);
    submit(container);
    await flush(2);
    expect(container.textContent).toContain("Sign in failed. Check your email and password.");
  });
});
