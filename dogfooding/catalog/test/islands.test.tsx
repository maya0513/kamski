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
import { makeApp } from "./helpers.ts";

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

function materialSelect(container: HTMLElement): HTMLSelectElement {
  const select = container.querySelector('select[aria-label="Material"]');
  if (select === null) {
    throw new Error("no material select");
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
    expect(list.total).toBe(2);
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
    expect(container.textContent).toContain("13 products shown");
    expect(container.textContent).toContain("Steel bookend");

    submitForm(container);
    await flush();
    expect(container.textContent).toContain("13 products shown");

    setChecked(categoryBox(container, 0), true);
    await flush();
    setChecked(categoryBox(container, 1), true);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("6 products shown");
    expect(container.textContent).not.toContain("Linen cushion");

    setChecked(categoryBox(container, 0), false);
    await flush();
    setValue(materialSelect(container), "oak");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("1 product shown");
    expect(container.textContent).toContain("Oak desk lamp");

    setChecked(categoryBox(container, 1), false);
    await flush();
    setValue(materialSelect(container), "any");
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
    expect(container.textContent).toContain("11 products shown");
    expect(container.textContent).not.toContain("Glass carafe");

    setValue(byLabel(container, "Maximum price"), "-5");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The catalog search failed",
    );
    expect(container.textContent).toContain("11 products shown");

    setValue(byLabel(container, "Maximum price"), "");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("11 products shown");
    unmount();
  });
});
