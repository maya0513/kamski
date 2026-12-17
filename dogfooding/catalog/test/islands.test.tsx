// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { products } from "../data.ts";
import { ProductFilter } from "../islands/ProductFilter.tsx";
import { apiClient } from "../lib/api.ts";
import {
  byLabel,
  flush,
  installFetch,
  mount,
  setChecked,
  setValue,
  submitForm,
} from "./dom-helpers.ts";
import { makeApp } from "./test-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function categoryBox(container: HTMLElement, index: number): HTMLInputElement {
  const boxes = container.querySelectorAll('fieldset input[type="checkbox"]');
  const box = boxes[index];
  if (box === undefined) {
    throw new Error(`no category checkbox at ${index}`);
  }
  return box as HTMLInputElement;
}

function selectByLabel(container: HTMLElement, label: string): HTMLSelectElement {
  const select = container.querySelector(`select[aria-label="${label}"]`);
  if (select === null) {
    throw new Error(`no select labelled ${label}`);
  }
  return select as HTMLSelectElement;
}

describe("typed client", () => {
  it("requests the search and detail endpoints through the generated client", async () => {
    const app = makeApp();
    installFetch(app);
    const list = await apiClient().request("GET /api/products", {
      query: { category: ["kitchen"], inStock: "true" },
    });
    expect(list.total).toBe(6);
    const detail = await apiClient().request("GET /api/products/[slug]", {
      params: { slug: "ceramic-vase" },
    });
    expect(detail.name).toBe("Ceramic vase");
  });
});

describe("ProductFilter island", () => {
  it("filters through the typed client and reports failures", async () => {
    const app = makeApp();
    installFetch(app);
    const { container, unmount } = mount(<ProductFilter products={products} />);
    expect(container.textContent).toContain("24 products shown");
    expect(container.textContent).toContain("Steel bookend");

    submitForm(container);
    await flush();
    expect(container.textContent).toContain("24 products shown");

    setChecked(categoryBox(container, 0), true);
    await flush();
    setChecked(categoryBox(container, 1), true);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("12 products shown");
    expect(container.textContent).not.toContain("Linen cushion");

    setChecked(categoryBox(container, 0), false);
    await flush();
    setValue(selectByLabel(container, "Material"), "oak");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("1 product shown");
    expect(container.textContent).toContain("Oak desk lamp");

    setChecked(categoryBox(container, 1), false);
    await flush();
    setValue(selectByLabel(container, "Material"), "any");
    await flush();
    setValue(byLabel(container, "Maximum price"), "4000");
    await flush();
    setValue(byLabel(container, "Name search"), "MUG");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("1 product shown");
    expect(container.textContent).toContain("Stoneware mug");

    setValue(byLabel(container, "Maximum price"), "");
    await flush();
    setValue(byLabel(container, "Name search"), "");
    await flush();
    setChecked(byLabel(container, "In stock only"), true);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("22 products shown");
    expect(container.textContent).not.toContain("Glass carafe");

    setValue(selectByLabel(container, "Subcategory"), "tableware");
    await flush();
    setValue(selectByLabel(container, "Price band"), "under-5000");
    await flush();
    setValue(selectByLabel(container, "Sort by"), "price-asc");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("3 products shown");
    expect(container.textContent).toContain("Glass storage jar");
    expect(container.textContent).not.toContain("Glass carafe");
    const firstLink = container.querySelector('ul a[href^="/products/"]');
    expect(firstLink?.textContent).toBe("Glass storage jar");

    setValue(selectByLabel(container, "Subcategory"), "any");
    await flush();
    setValue(selectByLabel(container, "Price band"), "any");
    await flush();
    setValue(selectByLabel(container, "Sort by"), "featured");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("22 products shown");

    setValue(byLabel(container, "Maximum price"), "-5");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The catalog search failed",
    );
    expect(container.textContent).toContain("22 products shown");

    setValue(byLabel(container, "Maximum price"), "");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("22 products shown");
    unmount();
  });
});
