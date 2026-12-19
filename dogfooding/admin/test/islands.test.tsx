// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminActions } from "../islands/AdminActions.tsx";
import { LoginForm } from "../islands/LoginForm.tsx";
import { PasskeyRegister } from "../islands/PasskeyRegister.tsx";
import { PasskeySignIn } from "../islands/PasskeySignIn.tsx";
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

function fakePublicKeyCredential(): void {
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
}

function stubCredentials(credentials: unknown): void {
  vi.stubGlobal("navigator", { credentials });
}

function stubLocation(): ReturnType<typeof vi.fn> {
  const assign = vi.fn(),
    original = globalThis.location;
  vi.stubGlobal("location", {
    assign,
    href: original.href,
    origin: original.origin,
    pathname: "/login",
    search: "",
  });
  return assign;
}

const authenticateOptions = {
  allowCredentials: [{ id: "Y3JlZA", type: "public-key" }],
  challenge: "Y2hhbGxlbmdl",
  rpId: "localhost",
  timeout: 60000,
  userVerification: "preferred",
};

const registerOptions = {
  attestation: "none",
  authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  challenge: "Y2hhbGxlbmdl",
  excludeCredentials: [{ id: "b2xk", type: "public-key" }],
  pubKeyCredParams: [{ alg: -7, type: "public-key" }],
  rp: { id: "localhost", name: "Admin Console" },
  timeout: 60000,
  user: { displayName: "Alex Morgan", id: "u-admin", name: "admin@console.example" },
};

function assertionCredential(userHandle: ArrayBuffer | null) {
  return {
    id: "Y3JlZA",
    response: {
      authenticatorData: new Uint8Array([1, 2, 3]).buffer,
      clientDataJSON: new Uint8Array([4, 5]).buffer,
      signature: new Uint8Array([6, 7, 8, 9]).buffer,
      userHandle,
    },
  };
}

describe("PasskeySignIn island", () => {
  it("renders no button without WebAuthn support", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    stubCredentials({ get: vi.fn() });
    const { container } = mount(<PasskeySignIn />);
    await flush();
    expect(container.querySelector("button")).toBeNull();
    fakePublicKeyCredential();
    stubCredentials(undefined);
    const second = mount(<PasskeySignIn />);
    await flush();
    expect(second.container.querySelector("button")).toBeNull();
  });

  it("signs in with a passkey and navigates to the next path", async () => {
    fakePublicKeyCredential();
    const get = vi.fn(async () => assertionCredential(null));
    stubCredentials({ get });
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return url.includes("/options")
        ? Response.json(authenticateOptions)
        : Response.json({ name: "Alex Morgan", role: "admin" });
    });
    const assign = stubLocation();
    const { container } = mount(<PasskeySignIn next="/admin" />);
    await flush();
    buttonByText(container, "Continue with a passkey").click();
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith("/admin");
    });
    expect(get).toHaveBeenCalledOnce();
    expect(bodies[1]).toMatchObject({
      challenge: "Y2hhbGxlbmdl",
      id: "Y3JlZA",
      response: { userHandle: null },
    });
  });

  it("navigates to the account page without a next path", async () => {
    fakePublicKeyCredential();
    stubCredentials({ get: vi.fn(async () => assertionCredential(new Uint8Array([9]).buffer)) });
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("/options")
        ? Response.json(authenticateOptions)
        : Response.json({ name: "Alex Morgan", role: "admin" }),
    );
    const assign = stubLocation();
    const { container } = mount(<PasskeySignIn />);
    await flush();
    buttonByText(container, "Continue with a passkey").click();
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith("/account");
    });
  });

  it("reports a cancelled passkey sign-in", async () => {
    fakePublicKeyCredential();
    stubCredentials({ get: vi.fn(async () => null) });
    vi.stubGlobal("fetch", async () => Response.json(authenticateOptions));
    const { container } = mount(<PasskeySignIn />);
    await flush();
    buttonByText(container, "Continue with a passkey").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Passkey sign-in failed.");
    });
  });
});

describe("PasskeyRegister island", () => {
  it("registers a passkey with the CSRF token attached", async () => {
    fakePublicKeyCredential();
    const create = vi.fn(async () => ({
      id: "bmV3",
      response: {
        attestationObject: new Uint8Array([1, 2]).buffer,
        clientDataJSON: new Uint8Array([3, 4]).buffer,
      },
    }));
    stubCredentials({ create });
    document.cookie = "__Host-kamski_csrf=csrf-token-1; Path=/; Secure";
    const headersSeen: Record<string, string>[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      headersSeen.push(init?.headers as Record<string, string>);
      return url.includes("/options")
        ? Response.json(registerOptions)
        : Response.json({ id: "bmV3", ok: true });
    });
    const { container } = mount(<PasskeyRegister />);
    await flush();
    buttonByText(container, "Register a passkey").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Passkey registered.");
    });
    expect(create).toHaveBeenCalledOnce();
    expect(headersSeen[0]?.["x-csrf-token"]).toBe("csrf-token-1");
    expect(headersSeen[1]?.["x-csrf-token"]).toBe("csrf-token-1");
  });

  it("reports a cancelled registration and hides without support", async () => {
    fakePublicKeyCredential();
    stubCredentials({ create: vi.fn(async () => null) });
    vi.stubGlobal("fetch", async () => Response.json(registerOptions));
    const { container } = mount(<PasskeyRegister />);
    await flush();
    buttonByText(container, "Register a passkey").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Passkey registration failed.");
    });
    vi.stubGlobal("PublicKeyCredential", undefined);
    const second = mount(<PasskeyRegister />);
    await flush();
    expect(second.container.querySelector("button")).toBeNull();
  });
});
