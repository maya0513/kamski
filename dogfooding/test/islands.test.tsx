// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddToCart } from "../islands/AddToCart.tsx";
import { CartWidget } from "../islands/CartWidget.tsx";
import { DigFeed } from "../islands/DigFeed.tsx";
import { DigRadio } from "../islands/DigRadio.tsx";
import { FieldNote } from "../islands/FieldNote.tsx";
import { apiClient, clearCsrfToken, readCsrfToken, writeCsrfToken } from "../lib/api.ts";
import { entryValue, textValue } from "../lib/form-values.ts";
import {
  addToCart,
  cartCount,
  cartLines,
  clearCart,
  refreshCart,
  setCartQty,
} from "../lib/cart-store.ts";
import { flush, installFetch, mount } from "./dom-helpers.ts";
import { makeApp } from "./helpers.ts";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearCart();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cart store", () => {
  it("starts empty and persists additions", () => {
    expect(cartCount()).toBe(0);
    addToCart("plush-trex");
    addToCart("plush-trex");
    addToCart("field-guide");
    expect(cartLines.value).toEqual([
      { qty: 2, slug: "plush-trex" },
      { qty: 1, slug: "field-guide" },
    ]);
    expect(cartCount()).toBe(3);
    expect(localStorage.getItem("saurus-cart")).toContain("plush-trex");
  });

  it("updates quantities and drops lines at zero", () => {
    addToCart("plush-trex");
    setCartQty("plush-trex", 5);
    expect(cartLines.value).toEqual([{ qty: 5, slug: "plush-trex" }]);
    setCartQty("plush-trex", 0);
    expect(cartLines.value).toEqual([]);
    addToCart("fossil-kit");
    setCartQty("fossil-kit", -2);
    expect(cartLines.value).toEqual([]);
  });

  it("keeps other lines untouched when one line changes", () => {
    addToCart("plush-trex");
    addToCart("field-guide");
    setCartQty("plush-trex", 3);
    expect(cartLines.value).toEqual([
      { qty: 3, slug: "plush-trex" },
      { qty: 1, slug: "field-guide" },
    ]);
  });

  it("announces changes with a window event", () => {
    const seen: string[] = [];
    const listener = (): void => {
      seen.push("changed");
    };
    window.addEventListener("saurus-cart-changed", listener);
    addToCart("plush-trex");
    window.removeEventListener("saurus-cart-changed", listener);
    expect(seen).toEqual(["changed"]);
  });

  it("recovers from corrupt storage", () => {
    localStorage.setItem("saurus-cart", "{not json");
    refreshCart();
    expect(cartLines.value).toEqual([]);
    localStorage.setItem("saurus-cart", "42");
    refreshCart();
    expect(cartLines.value).toEqual([]);
    localStorage.setItem(
      "saurus-cart",
      JSON.stringify([
        { qty: 2, slug: "plush-trex" },
        { qty: "many", slug: "x" },
        null,
        "junk",
        { qty: 1 },
      ]),
    );
    refreshCart();
    expect(cartLines.value).toEqual([{ qty: 2, slug: "plush-trex" }]);
  });
});

describe("form value helper", () => {
  it("returns strings as-is and everything else as empty", () => {
    const file = new File(["x"], "x.txt");
    expect(textValue({ name: "Ada" }, "name")).toBe("Ada");
    expect(textValue({ photo: file }, "photo")).toBe("");
    expect(textValue({}, "missing")).toBe("");
    expect(entryValue({ name: "Ada" }, "name")).toBe("Ada");
    expect(entryValue({ photo: file }, "photo")).toBe(file);
    expect(entryValue({}, "missing")).toBe("");
  });
});

describe("api client helper", () => {
  it("round-trips the CSRF token through session storage", () => {
    expect(readCsrfToken()).toBeNull();
    writeCsrfToken("token-1");
    expect(readCsrfToken()).toBe("token-1");
    clearCsrfToken();
    expect(readCsrfToken()).toBeNull();
  });

  it("calls the API with and without a CSRF header", async () => {
    const app = makeApp();
    const jar = installFetch(app);
    const anonymous = await apiClient().request("GET /api/health");
    expect(anonymous.status).toBe("ok");
    writeCsrfToken("token-2");
    const withToken = await apiClient().request("GET /api/health");
    expect(withToken.status).toBe("ok");
    expect(jar.cookie()).toBe("");
  });
});

describe("CartWidget island", () => {
  it("shows the count and follows cart changes", async () => {
    const { container, unmount } = mount(<CartWidget />);
    await flush();
    expect(container.textContent).toContain("Cart (0)");
    addToCart("plush-trex");
    addToCart("plush-trex");
    await flush();
    expect(container.textContent).toContain("Cart (2)");
    unmount();
    addToCart("field-guide");
    await flush();
  });
});

describe("AddToCart island", () => {
  it("adds the product to the cart when clicked", async () => {
    const { container } = mount(
      <AddToCart name="Fossil excavation kit" slug="fossil-kit" stock={8} />,
    );
    await flush();
    const button = container.querySelector("button");
    if (button === null) {
      throw new Error("expected a button");
    }
    button.click();
    expect(cartLines.value).toEqual([{ qty: 1, slug: "fossil-kit" }]);
  });

  it("renders an out-of-stock note instead of a button", async () => {
    const { container } = mount(
      <AddToCart name="Triceratops skeleton model (1:20)" slug="skeleton-model" stock={0} />,
    );
    await flush();
    expect(container.textContent).toContain("Out of stock");
    expect(container.querySelector("button")).toBeNull();
  });
});

class FakeEventSource {
  public static instances: FakeEventSource[] = [];
  public closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  public constructor(public readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  public addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  public close(): void {
    this.closed = true;
  }

  public emit(type: string, data: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data }));
    }
  }
}

describe("DigFeed island", () => {
  it("lists discoveries from the event source and closes it on unmount", async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    const { container, unmount } = mount(<DigFeed />);
    await flush();
    expect(container.textContent).toContain("Listening to the dig radio");
    const source = FakeEventSource.instances[0];
    if (source === undefined) {
      throw new Error("expected an event source");
    }
    expect(source.url).toBe("/api/dig/events");
    for (let i = 1; i <= 6; i += 1) {
      source.emit(
        "discovery",
        JSON.stringify({ find: `find ${i}`, sector: "Sector 7", when: `2026-12-09T00:00:0${i}Z` }),
      );
    }
    await flush();
    expect(container.textContent).toContain("find 6");
    expect(container.textContent).not.toContain("find 1");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    unmount();
    await flush();
    expect(source.closed).toBe(true);
  });
});

describe("simple live islands", () => {
  it("renders the field note and the dig radio panel", async () => {
    const note = mount(<FieldNote note="Photograph everything first." />);
    await flush();
    expect(note.container.textContent).toContain("Photograph everything first.");
    const radio = mount(<DigRadio />);
    await flush();
    expect(radio.container.textContent).toContain("Dig radio");
  });
});
