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

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (entry) => entry.textContent === text,
  );
  if (button === undefined) {
    throw new Error(`no button labelled ${text}`);
  }
  return button as HTMLButtonElement;
}

describe("typed client", () => {
  it("requests the search and detail endpoints through the generated client", async () => {
    const app = makeApp();
    installFetch(app);
    const { body: list } = await apiClient().request("GET /api/products", {
      query: { category: ["kitchen"], inStock: "true" },
    });
    expect(list.total).toBe(995);
    expect(list.items).toHaveLength(24);
    expect(list.totalPages).toBe(42);
    const { body: second } = await apiClient().request("GET /api/products", {
      query: { page: "2", perPage: "48" },
    });
    expect(second.page).toBe(2);
    expect(second.perPage).toBe(48);
    expect(second.items).toHaveLength(48);
    const { body: detail } = await apiClient().request("GET /api/products/[slug]", {
      params: { slug: "ceramic-vase" },
    });
    expect(detail.name).toBe("Ceramic vase");
  });
});

describe("ProductFilter island", () => {
  it("filters and paginates through the typed client and reports failures", async () => {
    const app = makeApp();
    installFetch(app);
    const { container, unmount } = mount(
      <ProductFilter products={products.slice(0, 24)} total={3864} totalPages={161} />,
    );
    expect(container.textContent).toContain("3864 products found, 24 shown");
    expect(container.textContent).toContain("Page 1 of 161");
    expect(container.textContent).toContain("Steel bookend");
    expect(buttonByText(container, "Previous page").disabled).toBe(true);
    expect(buttonByText(container, "Next page").disabled).toBe(false);

    buttonByText(container, "Next page").click();
    await flush();
    expect(container.textContent).toContain("Page 2 of 161");
    expect(container.textContent).toContain("Stoneware mug — Amber, plain, small");
    expect(buttonByText(container, "Previous page").disabled).toBe(false);

    buttonByText(container, "Previous page").click();
    await flush();
    expect(container.textContent).toContain("Page 1 of 161");
    expect(container.textContent).toContain("Steel bookend");

    submitForm(container);
    await flush();
    expect(container.textContent).toContain("3864 products found, 24 shown");

    setChecked(categoryBox(container, 0), true);
    await flush();
    setChecked(categoryBox(container, 1), true);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("1932 products found, 24 shown");
    expect(container.textContent).toContain("Page 1 of 81");
    expect(container.textContent).not.toContain("Linen cushion");

    setChecked(categoryBox(container, 0), false);
    await flush();
    setValue(selectByLabel(container, "Material"), "oak");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("161 products found, 24 shown");
    expect(container.textContent).toContain("Page 1 of 7");
    expect(container.textContent).toContain("Oak desk lamp");

    buttonByText(container, "Next page").click();
    await flush();
    expect(container.textContent).toContain("Page 2 of 7");
    expect(container.textContent).toContain("Oak desk lamp — Charcoal, ribbed, extra large");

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
    expect(container.textContent).toContain("161 products found, 24 shown");
    expect(container.textContent).toContain("Page 1 of 7");
    expect(container.textContent).toContain("Stoneware mug");

    setValue(byLabel(container, "Maximum price"), "");
    await flush();
    setValue(byLabel(container, "Name search"), "");
    await flush();
    setChecked(byLabel(container, "In stock only"), true);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("3443 products found, 24 shown");
    expect(container.textContent).not.toContain("Glass carafe");

    setValue(selectByLabel(container, "Subcategory"), "tableware");
    await flush();
    setValue(selectByLabel(container, "Price band"), "under-5000");
    await flush();
    setValue(selectByLabel(container, "Sort by"), "price-asc");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("492 products found, 24 shown");
    expect(container.textContent).toContain("Page 1 of 21");
    const firstLink = container.querySelector('ul a[href^="/products/"]');
    expect(firstLink?.textContent).toBe("Glass storage jar — Charcoal, ribbed, small");
    expect(firstLink?.getAttribute("href")).toBe(
      "/products/glass-storage-jar-charcoal-ribbed-small",
    );

    setValue(selectByLabel(container, "Subcategory"), "any");
    await flush();
    setValue(selectByLabel(container, "Price band"), "any");
    await flush();
    setValue(selectByLabel(container, "Sort by"), "featured");
    await flush();
    setValue(selectByLabel(container, "Per page"), "48");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("3443 products found, 48 shown");
    expect(container.textContent).toContain("Page 1 of 72");

    buttonByText(container, "Next page").click();
    await flush();
    expect(container.textContent).toContain("Page 2 of 72");
    expect(container.textContent).toContain("3443 products found, 48 shown");

    buttonByText(container, "Previous page").click();
    await flush();
    expect(container.textContent).toContain("Page 1 of 72");

    setValue(byLabel(container, "Maximum price"), "-5");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The catalog search failed",
    );
    expect(container.textContent).toContain("3443 products found, 48 shown");

    setValue(byLabel(container, "Maximum price"), "");
    await flush();
    setValue(byLabel(container, "Name search"), "Stoneware mug — Amber, plain, small");
    await flush();
    submitForm(container);
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("1 product found, 1 shown");
    expect(container.textContent).toContain("Page 1 of 1");
    expect(buttonByText(container, "Next page").disabled).toBe(true);

    setValue(byLabel(container, "Name search"), "teapot");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("0 products found, 0 shown");
    expect(container.textContent).toContain("Page 1 of 1");
    expect(buttonByText(container, "Next page").disabled).toBe(true);
    unmount();
  });
});
