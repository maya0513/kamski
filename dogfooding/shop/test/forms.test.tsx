// @vitest-environment happy-dom
import { readCsrfToken } from "@kamski-js/frontend/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminActions } from "../islands/AdminActions.tsx";
import { Cart } from "../islands/Cart.tsx";
import { LoginForm } from "../islands/LoginForm.tsx";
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
import { makeApp } from "./test-helpers.ts";

beforeEach(() => {
  localStorage.clear();
  clearCookies();
  clearCart();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function seedCart(lines: { qty: number; slug: string }[]): void {
  localStorage.setItem("corner-shop-cart", JSON.stringify(lines));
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
    seedCart([{ qty: 2, slug: "canvas-tote" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Canvas tote bag");
    expect(container.textContent).toContain("Total: ¥4800");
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
    seedCart([{ qty: 1, slug: "invisible-ink" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("invisible-ink is no longer available.");
    buttonByText(container, "+").click();
    await flush();
    expect(container.textContent).toContain("2");
    buttonByText(container, "Remove").click();
    await flush();
    expect(container.textContent).toContain("Your cart is empty.");
  });

  it("names the over-stock item and lets the quantity come back down", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 6, slug: "brass-lamp" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Not enough stock for brass-lamp.");
    expect(container.textContent).not.toContain("Total:");
    buttonByText(container, "−").click();
    await flush();
    expect(container.textContent).toContain("Total: ¥36000");
  });

  it("names coupon problems and generic pricing failures", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const { container } = mount(<Cart />);
    await flush();
    const coupon = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (coupon === null) {
      throw new Error("coupon input missing");
    }
    setValue(coupon, "NOPE");
    buttonByText(container, "Apply coupon").click();
    await flush();
    expect(container.textContent).toContain("That coupon code is not recognised.");
    expect(container.querySelector('input[type="text"]')).not.toBeNull();
    buttonByText(container, "−").click();
    await flush();
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const second = mount(<Cart />);
    await flush();
    const secondCoupon = second.container.querySelector<HTMLInputElement>('input[type="text"]');
    if (secondCoupon === null) {
      throw new Error("coupon input missing");
    }
    setValue(secondCoupon, "BIGSPEND20");
    buttonByText(second.container, "Apply coupon").click();
    await flush();
    expect(second.container.textContent).toContain("below the minimum for that coupon");
    await app.ctx.db.placeOrder({
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      lines: [{ name: "Brass lamp", price: 7200, productId: "brass-lamp", qty: 1 }],
      subtotal: 7200,
      userId: "u-mina",
      userName: "Mina",
    });
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const third = mount(<Cart />);
    await flush();
    const thirdCoupon = third.container.querySelector<HTMLInputElement>('input[type="text"]');
    if (thirdCoupon === null) {
      throw new Error("coupon input missing");
    }
    setValue(thirdCoupon, "LASTONE50");
    buttonByText(third.container, "Apply coupon").click();
    await flush();
    expect(third.container.textContent).toContain("That coupon has been used up.");
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const fourth = mount(<Cart />);
    await flush();
    expect(fourth.container.textContent).toContain("Could not price the cart.");
  });

  it("adjusts quantities and removes lines", async () => {
    const app = makeApp();
    installFetch(app);
    seedCart([{ qty: 1, slug: "notebook-set" }]);
    const { container } = mount(<Cart />);
    await flush();
    expect(container.textContent).toContain("Total: ¥1200");
    buttonByText(container, "+").click();
    await flush();
    expect(container.textContent).toContain("Total: ¥2400");
    buttonByText(container, "−").click();
    await flush();
    expect(container.textContent).toContain("Total: ¥1200");
    buttonByText(container, "Remove").click();
    await flush();
    expect(container.textContent).toContain("Your cart is empty.");
  });

  it("checks out end to end when signed in", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@corner-shop.example");
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const { container } = mount(<Cart />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    const address = container.querySelector<HTMLInputElement>('input[name="address"]');
    if (name === null || address === null) {
      throw new Error("checkout form missing");
    }
    setValue(name, "Mina Sato");
    setValue(address, "1 Corner Lane");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Order order-1 placed. Total: ¥7200");
    expect(localStorage.getItem("corner-shop-cart")).toBe("[]");
    expect(await app.ctx.db.countOrders()).toBe(1);
  });

  it("applies a coupon code to the quote and the checkout", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@corner-shop.example");
    seedCart([{ qty: 1, slug: "brass-lamp" }]);
    const { container } = mount(<Cart />);
    await flush();
    const coupon = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (coupon === null) {
      throw new Error("coupon input missing");
    }
    setValue(coupon, "WELCOME10");
    buttonByText(container, "Apply coupon").click();
    await flush();
    expect(container.textContent).toContain("Coupon WELCOME10: -¥720");
    expect(container.textContent).toContain("Total: ¥6480");
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    const address = container.querySelector<HTMLInputElement>('input[name="address"]');
    if (name === null || address === null) {
      throw new Error("checkout form missing");
    }
    setValue(name, "Mina Sato");
    setValue(address, "1 Corner Lane");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Order order-1 placed. Total: ¥6480");
  });

  it("shows per-field errors when checkout validation fails", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@corner-shop.example");
    seedCart([{ qty: 1, slug: "canvas-tote" }]);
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
    await seedSignedInState(jar, app, "mina@corner-shop.example");
    seedCart([{ qty: 4, slug: "workshop-ticket" }]);
    const { container } = mount(<Cart />);
    await flush();
    const name = container.querySelector<HTMLInputElement>('input[name="name"]');
    const address = container.querySelector<HTMLInputElement>('input[name="address"]');
    if (name === null || address === null) {
      throw new Error("checkout form missing");
    }
    setValue(name, "Mina");
    setValue(address, "1 Corner Lane");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Checkout failed.");
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Checkout failed.");
    expect(await app.ctx.db.countOrders()).toBe(0);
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
    setValue(email, "mina@corner-shop.example");
    setValue(password, "awning");
    submitForm(container);
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Signed in as Mina Sato (admin).");
    });
    expect(readCsrfToken()).not.toBeNull();
  });

  it("returns to the next path after signing in", async () => {
    const app = makeApp();
    installFetch(app);
    globalThis.history.pushState(null, "", "/login?next=%2Faccount");
    const assign = vi.fn();
    const original = globalThis.location;
    vi.stubGlobal("location", {
      assign,
      href: original.href,
      origin: original.origin,
      pathname: "/login",
      search: "?next=%2Faccount",
    });
    try {
      const { container } = mount(<LoginForm next="/account" />);
      await flush();
      const email = container.querySelector<HTMLInputElement>('input[name="email"]');
      const password = container.querySelector<HTMLInputElement>('input[name="password"]');
      if (email === null || password === null) {
        throw new Error("login form missing");
      }
      setValue(email, "mina@corner-shop.example");
      setValue(password, "awning");
      submitForm(container);
      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith("/account");
      });
    } finally {
      vi.unstubAllGlobals();
      globalThis.history.pushState(null, "", "/login");
    }
  });

  it("signs out when a session exists", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@corner-shop.example");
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
    const email = container.querySelector<HTMLInputElement>('input[name="email"]');
    const password = container.querySelector<HTMLInputElement>('input[name="password"]');
    if (email === null || password === null) {
      throw new Error("login form missing");
    }
    setValue(email, "mina@corner-shop.example");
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
    await seedSignedInState(jar, app, "mina@corner-shop.example");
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

describe("AdminActions island", () => {
  it("invalidates the shop-notice tag as an admin", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "mina@corner-shop.example");
    const { container } = mount(<AdminActions />);
    await flush();
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain('Cache tag "shop-notice" invalidated.');
  });

  it("uses the edited tag value and reports failures for members", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    await seedSignedInState(jar, app, "ren@corner-shop.example");
    const { container } = mount(<AdminActions />);
    await flush();
    const tag = container.querySelector<HTMLInputElement>('input[type="text"]');
    if (tag === null) {
      throw new Error("tag input missing");
    }
    setValue(tag, "products");
    buttonByText(container, "Invalidate tag").click();
    await flush();
    expect(container.textContent).toContain("Invalidation failed.");
  });
});
