// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { specimens } from "../data.ts";
import { AdminActions } from "../islands/AdminActions.tsx";
import { AppraisalForm } from "../islands/AppraisalForm.tsx";
import { Cart } from "../islands/Cart.tsx";
import { LoginForm } from "../islands/LoginForm.tsx";
import { ProfileForm } from "../islands/ProfileForm.tsx";
import { SpecimenFilter } from "../islands/SpecimenFilter.tsx";
import { clearCart, refreshCart } from "../lib/cart-store.ts";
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
  localStorage.clear();
  clearCookies();
  clearCart();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function seedCart(lines: { qty: number; slug: string }[]): void {
  localStorage.setItem("saurus-cart", JSON.stringify(lines));
  refreshCart();
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  for (const button of container.querySelectorAll("button")) {
    if (button.textContent?.trim() === text) {
      return button;
    }
  }
  throw new Error(`no button with text ${text}`);
}

describe("Cart island", () => {
  it("prices the cart and asks anonymous visitors to sign in", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 2, slug: "plush-trex" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("T. rex plush (40 cm)");
    expect(container.textContent).toContain("Total: ¥7600");
    expect(container.textContent).toContain("to check out");
  });

  it("shows the empty state for an empty cart", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Your cart is empty.");
  });

  it("reports a pricing failure for unknown products", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 1, slug: "real-dinosaur" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Could not price the cart.");
  });

  it("adjusts quantities and removes lines", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 1, slug: "field-guide" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Total: ¥2600");
    buttonByText(container, "+").click();
    await flush();
    expect(container.textContent).toContain("Total: ¥5200");
    buttonByText(container, "−").click();
    await flush();
    expect(container.textContent).toContain("Total: ¥2600");
    buttonByText(container, "Remove").click();
    await flush();
    expect(container.textContent).toContain("Your cart is empty.");
  });

  it("checks out end to end when signed in", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    seedCart([{ qty: 1, slug: "amber-pendant" }]);
    const { container } = mount(<Cart />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    const address = container.querySelector<HTMLInputElement>('input[name="address"]');
    if (name === null || address === null) {
      throw new Error("checkout form missing");
    }
    setValue(name, "Ada Kaseki");
    setValue(address, "1 Fossil Way");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Order order-1 placed. Total: ¥7200");
    expect(localStorage.getItem("saurus-cart")).toBe("[]");
    expect(app.ctx.orders).toHaveLength(1);
  });

  it("shows per-field errors when checkout validation fails", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    seedCart([{ qty: 1, slug: "plush-trex" }]);
    const { container } = mount(<Cart />);
    await flush();
    submitForm(container);
    await flush();
    expect(fieldError(container, "name")).not.toBe("");
    expect(fieldError(container, "address")).not.toBe("");
  });

  it("reports a checkout failure when stock runs out", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    seedCart([{ qty: 4, slug: "dig-ticket" }]);
    const { container } = mount(<Cart />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    const address = container.querySelector<HTMLInputElement>('input[name="address"]');
    if (name === null || address === null) {
      throw new Error("checkout form missing");
    }
    setValue(name, "Ada");
    setValue(address, "1 Fossil Way");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Checkout failed.");
  });
});

describe("LoginForm island", () => {
  it("signs in and receives the CSRF token cookie", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    const email = container.querySelector<HTMLInputElement>('input[name="email"]');
    const password = container.querySelector<HTMLInputElement>('input[name="password"]');
    if (email === null || password === null) {
      throw new Error("login form missing");
    }
    setValue(email, "ada@saurus.example");
    setValue(password, "amber");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Signed in as Ada Kaseki (admin).");
    expect(readCsrfToken()).not.toBeNull();
  });

  it("signs out when a session exists", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    const { container } = mount(<LoginForm />);
    await flush();
    buttonByText(container, "Sign out").click();
    await flush();
    expect(container.textContent).toContain("Signed out.");
    expect(readCsrfToken()).toBeNull();
  });

  it("reports bad credentials", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<LoginForm />);
    await flush();
    const email = container.querySelector<HTMLInputElement>('input[name="email"]');
    const password = container.querySelector<HTMLInputElement>('input[name="password"]');
    if (email === null || password === null) {
      throw new Error("login form missing");
    }
    setValue(email, "ada@saurus.example");
    setValue(password, "wrong");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Sign in failed.");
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
    await seedSignedInState(jar, app, "ada@saurus.example");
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

describe("ProfileForm island", () => {
  it("saves a new display name", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    const { container } = mount(<ProfileForm name="Ada Kaseki" />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    if (name === null) {
      throw new Error("profile form missing");
    }
    setValue(name, "Ada K.");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Profile saved.");
    expect(app.ctx.users.find((user) => user.id === "u-ada")?.name).toBe("Ada K.");
  });

  it("shows a field error for an empty name and a failure message on server errors", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    const { container } = mount(<ProfileForm name="Ada Kaseki" />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    if (name === null) {
      throw new Error("profile form missing");
    }
    setValue(name, "");
    submitForm(container);
    await flush();
    expect(fieldError(container, "name")).not.toBe("");
    const failingFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes("/api/profile")) {
        return new Response("nope", { status: 500 });
      }
      return jar.fetchStub(url, init);
    };
    vi.stubGlobal("fetch", failingFetch);
    setValue(name, "Ada");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Could not save your profile.");
  });
});

describe("SpecimenFilter island", () => {
  it("filters by era, diet, length, and name through the API", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<SpecimenFilter specimens={specimens} />);
    await flush();
    expect(container.textContent).toContain("9 specimens shown");
    const cretaceous = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[2];
    if (cretaceous === undefined) {
      throw new Error("era checkbox missing");
    }
    cretaceous.checked = true;
    cretaceous.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("4 specimens shown");
    cretaceous.checked = false;
    cretaceous.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    const diet = container.querySelector<HTMLSelectElement>("select");
    if (diet === null) {
      throw new Error("diet select missing");
    }
    setValue(diet, "carnivore");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("4 specimens shown");
    setValue(diet, "any");
    await flush();
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    const maxLength = inputs[0];
    if (maxLength === undefined) {
      throw new Error("maxLength input missing");
    }
    setValue(maxLength, "1");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("1 specimen shown");
    setValue(maxLength, "");
    await flush();
    const text = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (text === null) {
      throw new Error("search input missing");
    }
    setValue(text, "veloci");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Velociraptor");
    expect(container.textContent).toContain("1 specimen shown");
  });

  it("reports a failure when the API cannot be reached", async () => {
    vi.stubGlobal("fetch", async (): Promise<Response> => {
      throw new Error("network down");
    });
    const { container } = mount(<SpecimenFilter specimens={specimens} />);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The catalog search failed.");
  });
});

describe("AppraisalForm island", () => {
  function fillTextFields(container: HTMLElement): void {
    const submitter = container.querySelector<HTMLInputElement>('input[name="submitter"]');
    const contact = container.querySelector<HTMLInputElement>('input[name="contact"]');
    const fossilName = container.querySelector<HTMLInputElement>('input[name="fossilName"]');
    if (submitter === null || contact === null || fossilName === null) {
      throw new Error("appraisal form missing");
    }
    setValue(submitter, "Rin Sato");
    setValue(contact, "rin@example.org");
    setValue(fossilName, "a very round dinosaur");
  }

  function setPhoto(container: HTMLElement, file: File): void {
    const photo = container.querySelector<HTMLInputElement>('input[name="photo"]');
    if (photo === null) {
      throw new Error("photo input missing");
    }
    photo.files = [file] as unknown as FileList;
  }

  it("submits a valid appraisal and shows the receipt", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(
      container,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
    );
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as appraisal-1: find.png (4 bytes)");
    expect(app.ctx.appraisals).toHaveLength(1);
  });

  it("records the measured length and the lending consent", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    const length = container.querySelector<HTMLInputElement>('input[name="lengthCm"]');
    const willing = container.querySelector<HTMLInputElement>('input[name="willingToLend"]');
    if (length === null || willing === null) {
      throw new Error("appraisal form missing");
    }
    setValue(length, "120");
    willing.click();
    setPhoto(
      container,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
    );
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as appraisal-1: find.png (4 bytes)");
    expect(app.ctx.appraisals[0]?.lengthCm).toBe(120);
    expect(app.ctx.appraisals[0]?.willingToLend).toBe(true);
  });

  it("leaves the length unknown and the consent off when not provided", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(
      container,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
    );
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as appraisal-1: find.png (4 bytes)");
    expect(app.ctx.appraisals[0]?.lengthCm).toBeNull();
    expect(app.ctx.appraisals[0]?.willingToLend).toBe(false);
  });

  it("submits when the optional fields are not in the markup at all", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    const length = container.querySelector<HTMLInputElement>('input[name="lengthCm"]');
    const note = container.querySelector<HTMLInputElement>('input[name="note"]');
    if (length === null || note === null) {
      throw new Error("appraisal form missing");
    }
    length.remove();
    note.remove();
    setPhoto(
      container,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
    );
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Received as appraisal-1: find.png (4 bytes)");
    expect(app.ctx.appraisals[0]?.note).toBe("");
    expect(app.ctx.appraisals[0]?.lengthCm).toBeNull();
    expect(app.ctx.appraisals[0]?.willingToLend).toBe(false);
  });

  it("shows the length error for an out-of-range length", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    const length = container.querySelector<HTMLInputElement>('input[name="lengthCm"]');
    if (length === null) {
      throw new Error("appraisal form missing");
    }
    setValue(length, "-5");
    setPhoto(
      container,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "find.png", { type: "image/png" }),
    );
    submitForm(container);
    await flush();
    expect(fieldError(container, "lengthCm")).not.toBe("");
    expect(app.ctx.appraisals).toHaveLength(0);
  });

  it("shows the photo error for an oversized file", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File([new Uint8Array(200_001)], "big.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(fieldError(container, "photo")).not.toBe("");
  });

  it("shows the contact error for a bad email", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    const contact = container.querySelector<HTMLInputElement>('input[name="contact"]');
    if (contact === null) {
      throw new Error("contact input missing");
    }
    setValue(contact, "not-an-email");
    setPhoto(container, new File([new Uint8Array([1, 2, 3])], "find.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(fieldError(container, "contact")).not.toBe("");
  });

  it("reports a generic failure for a non-JSON server error", async () => {
    vi.stubGlobal("fetch", async (): Promise<Response> => new Response("oops", { status: 500 }));
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File([new Uint8Array([1])], "find.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The appraisal could not be submitted.");
  });

  it("reports a generic failure for a non-validation 400", async () => {
    vi.stubGlobal(
      "fetch",
      async (): Promise<Response> =>
        new Response(JSON.stringify({ error: "other" }), {
          headers: { "content-type": "application/json" },
          status: 400,
        }),
    );
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File([new Uint8Array([1])], "find.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The appraisal could not be submitted.");
  });

  it("reports a generic failure for a 400 with a non-object body", async () => {
    vi.stubGlobal(
      "fetch",
      async (): Promise<Response> =>
        new Response(JSON.stringify("just a string"), {
          headers: { "content-type": "application/json" },
          status: 400,
        }),
    );
    const { container } = mount(<AppraisalForm />);
    await flush();
    fillTextFields(container);
    setPhoto(container, new File([new Uint8Array([1])], "find.png", { type: "image/png" }));
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("The appraisal could not be submitted.");
  });
});

describe("AdminActions island", () => {
  it("invalidates the park-status tag as an admin", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ada@saurus.example");
    const { container } = mount(<AdminActions />);
    await flush();
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain('Cache tag "park-status" invalidated.');
  });

  it("uses the edited tag value and reports failures for members", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "kenji@saurus.example");
    const { container } = mount(<AdminActions />);
    await flush();
    const tag = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (tag === null) {
      throw new Error("tag input missing");
    }
    setValue(tag, "specimens");
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain("Invalidation failed.");
  });
});
