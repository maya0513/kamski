// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BatchForm } from "../islands/BatchForm.tsx";
import { ClientClock } from "../islands/ClientClock.tsx";
import { CompactDeskNote } from "../islands/CompactDeskNote.tsx";
import { DeskStats } from "../islands/DeskStats.tsx";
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
import { pngBytes } from "./image-fixtures.ts";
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
    return new File([pngBytes(900, 900) as BlobPart], "market.png", {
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
    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        "Received as post-3: Night market (market.png, 64 bytes, 900×900; thumbnail 320×320)",
      );
    });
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
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Received as post-3");
    });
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
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Received as post-3");
    });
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
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Received as post-3");
    });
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
    setPhoto(
      container,
      new File([pngBytes(900, 900, 4_000_001) as BlobPart], "big.png", { type: "image/png" }),
    );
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

describe("BatchForm island", () => {
  function fillBatch(container: HTMLElement): void {
    setValue(inputByName(container, "title"), "Harbour series");
    setValue(inputByName(container, "photographer"), "Rin Sato");
    setValue(inputByName(container, "contact"), "rin@example.org");
  }

  function setPhotos(container: HTMLElement, files: File[]): void {
    inputByName(container, "photos").files = files as unknown as FileList;
  }

  it("submits several photos and lists the receipts", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<BatchForm />);
    await flush();
    fillBatch(container);
    setPhotos(container, [
      new File([pngBytes(1600, 900) as BlobPart], "one.png", { type: "image/png" }),
      new File([pngBytes(900, 900) as BlobPart], "two.png", { type: "image/png" }),
    ]);
    submitForm(container);
    await flush();
    await flush();
    expect(container.textContent).toContain("Received 2 photos as batch-1");
    expect(container.textContent).toContain("post-3: one.png (1600×900)");
    expect(app.ctx.posts).toHaveLength(4);
  });

  it("shows per-field errors for an empty batch form", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "contributor@photodesk.example");
    const { container } = mount(<BatchForm />);
    await flush();
    submitForm(container);
    await flush();
    expect(fieldError(container, "title")).not.toBe("");
    expect(fieldError(container, "contact")).not.toBe("");
  });

  it("reports a failure for anonymous visitors", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<BatchForm />);
    await flush();
    fillBatch(container);
    setPhotos(container, [
      new File([pngBytes(10, 10) as BlobPart], "one.png", { type: "image/png" }),
    ]);
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The batch could not be sent.");
  });
});

describe("desk islands", () => {
  it("renders the ledger, the pocket note, and the client clock", async () => {
    const stats = mount(
      <DeskStats
        archiveBytes={12345678901234567890n}
        counts={new Map([["photos on the desk", 2]])}
        formats={new Set(["image/png", "image/jpeg"])}
        openedAt={new Date("2026-11-01T09:00:00.000Z")}
      />,
    );
    await flush();
    expect(stats.container.textContent).toContain("12345678901234567890 bytes");
    expect(stats.container.textContent).toContain("image/png, image/jpeg");
    expect(stats.container.textContent).toContain("photos on the desk: 2");
    const note = mount(<CompactDeskNote />);
    await flush();
    expect(note.container.textContent).toContain("Pocket desk note");
    const clock = mount(<ClientClock />);
    await flush();
    expect(clock.container.textContent).toContain("Desk clock, from your device:");
    expect(clock.container.textContent).not.toContain("has not ticked");
  });
});
