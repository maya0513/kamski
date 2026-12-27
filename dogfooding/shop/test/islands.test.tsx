// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddToCart } from "../islands/AddToCart.tsx";
import { CartWidget } from "../islands/CartWidget.tsx";
import { apiClient } from "../lib/api.ts";
import {
  addToCart,
  cartCount,
  cartLines,
  clearCart,
  refreshCart,
  setCartQty,
} from "../lib/cart-store.ts";
import { clearCookies, flush, installFetch, mount } from "./dom-helpers.ts";
import { makeApp } from "./test-helpers.ts";

beforeEach(() => {
  localStorage.clear();
  clearCookies();
  clearCart();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cart store", () => {
  it("starts empty and persists additions", () => {
    expect(cartCount()).toBe(0);
    addToCart("canvas-tote");
    addToCart("canvas-tote");
    addToCart("notebook-set");
    expect(cartLines.value).toEqual([
      { qty: 2, slug: "canvas-tote" },
      { qty: 1, slug: "notebook-set" },
    ]);
    expect(cartCount()).toBe(3);
    expect(localStorage.getItem("corner-shop-cart")).toContain("canvas-tote");
  });

  it("updates quantities and drops lines at zero", () => {
    addToCart("canvas-tote");
    setCartQty("canvas-tote", 5);
    expect(cartLines.value).toEqual([{ qty: 5, slug: "canvas-tote" }]);
    setCartQty("canvas-tote", 0);
    expect(cartLines.value).toEqual([]);
    addToCart("enamel-mug");
    setCartQty("enamel-mug", -2);
    expect(cartLines.value).toEqual([]);
  });

  it("keeps other lines untouched when one line changes", () => {
    addToCart("canvas-tote");
    addToCart("notebook-set");
    setCartQty("canvas-tote", 3);
    expect(cartLines.value).toEqual([
      { qty: 3, slug: "canvas-tote" },
      { qty: 1, slug: "notebook-set" },
    ]);
  });

  it("notifies subscribers of the cart signal when the cart changes", () => {
    const seen: number[] = [];
    const unsubscribe = cartLines.subscribe(() => {
      seen.push(cartCount());
    });
    addToCart("canvas-tote");
    addToCart("canvas-tote");
    unsubscribe();
    addToCart("notebook-set");
    expect(seen).toEqual([0, 1, 2]);
  });

  it("recovers from corrupt storage", () => {
    localStorage.setItem("corner-shop-cart", "{not json");
    refreshCart();
    expect(cartLines.value).toEqual([]);
    localStorage.setItem("corner-shop-cart", "42");
    refreshCart();
    expect(cartLines.value).toEqual([]);
    localStorage.setItem(
      "corner-shop-cart",
      JSON.stringify([
        { qty: 2, slug: "canvas-tote" },
        { qty: "many", slug: "x" },
        null,
        "junk",
        { qty: 1 },
      ]),
    );
    refreshCart();
    expect(cartLines.value).toEqual([{ qty: 2, slug: "canvas-tote" }]);
  });

  it("follows cart changes announced by another island", () => {
    localStorage.setItem("corner-shop-cart", JSON.stringify([{ qty: 3, slug: "notebook-set" }]));
    window.dispatchEvent(new CustomEvent("corner-shop-cart-changed"));
    expect(cartLines.value).toEqual([{ qty: 3, slug: "notebook-set" }]);
    expect(cartCount()).toBe(3);
  });

  it("works without a window, as during server rendering", async () => {
    vi.stubGlobal("window", undefined);
    vi.resetModules();
    try {
      const fresh = await import("../lib/cart-store.ts");
      fresh.clearCart();
      expect(fresh.cartLines.value).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe("api client helper", () => {
  it("calls the API through the generated client", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    const { body: health } = await apiClient().request("GET /api/health");
    expect(health.status).toBe("ok");
    expect(jar.cookie()).toBe("");
  });
});

describe("CartWidget island", () => {
  it("shows the count and follows cart changes", async () => {
    const { container, unmount } = mount(<CartWidget />);
    await flush();
    expect(container.textContent).toContain("Cart (0)");
    addToCart("canvas-tote");
    addToCart("canvas-tote");
    await flush();
    expect(container.textContent).toContain("Cart (2)");
    unmount();
    addToCart("notebook-set");
    await flush();
  });
});

describe("AddToCart island", () => {
  it("adds the product to the cart when clicked", async () => {
    const { container } = mount(<AddToCart name="Enamel mug" slug="enamel-mug" stock={8} />);
    await flush();
    const button = container.querySelector("button");
    if (button === null) {
      throw new Error("expected a button");
    }
    button.click();
    expect(cartLines.value).toEqual([{ qty: 1, slug: "enamel-mug" }]);
  });

  it("renders an out-of-stock note instead of a button", async () => {
    const { container } = mount(<AddToCart name="Wooden stool" slug="wooden-stool" stock={0} />);
    await flush();
    expect(container.textContent).toContain("Out of stock");
    expect(container.querySelector("button")).toBeNull();
  });
});
