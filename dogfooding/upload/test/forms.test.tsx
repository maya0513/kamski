// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "../islands/LoginForm.tsx";
import { PostForm } from "../islands/PostForm.tsx";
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
import { makeApp } from "./helpers.ts";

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

function inputByName(container: HTMLElement, name: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (input === null) {
    throw new Error(`no input named ${name}`);
  }
  return input;
}

describe("LoginForm island", () => {
  it("signs in and receives the CSRF token cookie", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    setValue(inputByName(container, "email"), "editor@photodesk.example");
    setValue(inputByName(container, "password"), "darkroom");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed in as Mina Hart (editor).");
    });
    expect(readCsrfToken()).not.toBeNull();
  });

  it("signs out when a session exists", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "editor@photodesk.example");
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed out.");
    });
    expect(readCsrfToken()).toBeNull();
  });

  it("reports bad credentials", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    setValue(inputByName(container, "email"), "editor@photodesk.example");
    setValue(inputByName(container, "password"), "wrong");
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
    await seedSignedInState(jar, app, "editor@photodesk.example");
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
    expect(readCsrfToken()).toBeNull();
  });
});

describe("PostForm island", () => {
  function fillTextFields(container: HTMLElement): void {
    setValue(inputByName(container, "title"), "Night market");
    setValue(inputByName(container, "photographer"), "Rin Sato");
    setValue(inputByName(container, "contact"), "rin@example.org");
  }

  function setPhoto(container: HTMLElement, file: File): void {
    const photo = inputByName(container, "photo");
    photo.files = [file] as unknown as FileList;
  }

  function smallPhoto(): File {
    return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "market.png", {
      type: "image/png",
    });
  }

  it("submits a valid photo and shows the receipt", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setValue(inputByName(container, "caption"), "Lanterns after rain.");
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain(
      "Received as post-3: Night market (market.png, 4 bytes)",
    );
    expect(app.ctx.posts).toHaveLength(3);
    expect(app.ctx.posts[2]?.caption).toBe("Lanterns after rain.");
  });

  it("records the edition size and the featured flag", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setValue(inputByName(container, "editionSize"), "25");
    inputByName(container, "featured").click();
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as post-3");
    expect(app.ctx.posts[2]?.editionSize).toBe(25);
    expect(app.ctx.posts[2]?.featured).toBe(true);
  });

  it("leaves the optional fields unset when they are not provided", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as post-3");
    expect(app.ctx.posts[2]?.caption).toBe("");
    expect(app.ctx.posts[2]?.editionSize).toBeNull();
    expect(app.ctx.posts[2]?.featured).toBe(false);
  });

  it("submits when the optional fields are not in the markup at all", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    inputByName(container, "editionSize").remove();
    inputByName(container, "caption").remove();
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as post-3");
    expect(app.ctx.posts[2]?.caption).toBe("");
    expect(app.ctx.posts[2]?.editionSize).toBeNull();
  });

  it("shows the edition size error for an out-of-range value", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setValue(inputByName(container, "editionSize"), "0");
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(fieldError(container, "editionSize")).not.toBe("");
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("shows the photo error for an oversized file", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File([new Uint8Array(200_001)], "big.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(fieldError(container, "photo")).not.toBe("");
  });

  it("shows the photo error for a file of the wrong type", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File(["plain text"], "market.txt", { type: "text/plain" }));
    submitForm(container);
    await flush();
    expect(fieldError(container, "photo")).not.toBe("");
  });

  it("shows the contact error for a bad email", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setValue(inputByName(container, "contact"), "not-an-email");
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(fieldError(container, "contact")).not.toBe("");
  });

  it("shows per-field errors for empty required fields", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<PostForm />);
    await flush();
    submitForm(container);
    await flush();
    expect(fieldError(container, "title")).not.toBe("");
    expect(fieldError(container, "photographer")).not.toBe("");
    expect(fieldError(container, "contact")).not.toBe("");
  });

  it("asks anonymous visitors to sign in", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The submission could not be sent.");
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("reports a generic failure for a non-JSON server error", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    vi.stubGlobal("fetch", async (): Promise<Response> => new Response("oops", { status: 500 }));
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The submission could not be sent.");
  });

  it("reports a generic failure for a non-validation 400", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    vi.stubGlobal(
      "fetch",
      async (): Promise<Response> =>
        new Response(JSON.stringify({ error: "other" }), {
          headers: { "content-type": "application/json" },
          status: 400,
        }),
    );
    const { container } = mount(<PostForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, smallPhoto());
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The submission could not be sent.");
  });
});
