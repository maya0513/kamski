import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import type { Inputs } from "#kamski/client";
import type {
  Category,
  Material,
  Product,
  SortOrder,
  Subcategory,
} from "../data.ts";
import { PRICE_BANDS, type PriceBand } from "../lib/price-bands.ts";
import { useClientEnv } from "#kamski/env";
import { apiClient } from "../lib/api.ts";

type ProductQuery = Inputs["GET /api/products"]["query"];

export interface ProductFilterProps {
  products: Product[];
  total: number;
  totalPages: number;
}

const CATEGORIES: Category[] = ["kitchen", "lighting", "furniture", "textiles", "decor"];
const MATERIALS: Material[] = ["ceramic", "steel", "glass", "oak", "paper", "linen", "wool"];
const SUBCATEGORIES: Subcategory[] = [
  "cookware",
  "tableware",
  "table-lamps",
  "floor-lamps",
  "tables",
  "storage",
  "soft-furnishings",
  "curtains",
  "vases",
  "objects",
];
const PAGE_SIZES = [24, 48, 96];
const SORTS: { value: SortOrder; label: string }[] = [
  { label: "Featured", value: "featured" },
  { label: "Price, low to high", value: "price-asc" },
  { label: "Price, high to low", value: "price-desc" },
  { label: "Highest rated", value: "rating" },
  { label: "Name", value: "name" },
];

export function ProductFilter(props: ProductFilterProps) {
  const { FREE_SHIPPING_THRESHOLD_YEN: freeShippingThreshold, SUPPORT_URL: supportUrl } =
    useClientEnv();
  const [selectedCategories, setSelectedCategories] = useState<Category[]>([]);
  const [material, setMaterial] = useState<Material | "any">("any");
  const [subcategory, setSubcategory] = useState<Subcategory | "any">("any");
  const [priceBand, setPriceBand] = useState<PriceBand | "any">("any");
  const [sort, setSort] = useState<SortOrder>("featured");
  const [maxPrice, setMaxPrice] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Product[]>(props.products);
  const [total, setTotal] = useState(props.total);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(props.totalPages);
  const [perPage, setPerPage] = useState(PAGE_SIZES[0] as number);
  const [error, setError] = useState("");

  const toggleCategory = (category: Category, checked: boolean): void => {
    setSelectedCategories((current) =>
      checked ? [...current, category] : current.filter((entry) => entry !== category),
    );
  };

  const fetchPage = async (requestedPage: number): Promise<void> => {
    try {
      const query: ProductQuery = { page: String(requestedPage), perPage: String(perPage) };
      if (selectedCategories.length > 0) {
        query.category = selectedCategories;
      }
      if (material !== "any") {
        query.material = material;
      }
      if (subcategory !== "any") {
        query.subcategory = subcategory;
      }
      if (priceBand !== "any") {
        query.priceBand = priceBand;
      }
      if (sort !== "featured") {
        query.sort = sort;
      }
      if (maxPrice !== "") {
        query.maxPrice = maxPrice;
      }
      if (inStockOnly) {
        query.inStock = "true";
      }
      if (q !== "") {
        query.q = q;
      }
      const { body: output } = await apiClient().request("GET /api/products", { query });
      setResults(output.items);
      setTotal(output.total);
      setPage(output.page);
      setTotalPages(output.totalPages);
      setError("");
    } catch {
      setError("The catalog search failed. Please try again.");
    }
  };

  const apply = async (event: Event): Promise<void> => {
    event.preventDefault();
    await fetchPage(1);
  };

  return (
    <section>
      <p>
        Free shipping on orders over ¥{freeShippingThreshold}. Questions?{" "}
        <a href={supportUrl}>Contact support</a>.
      </p>
      <form onSubmit={(event) => void apply(event)}>
        <fieldset>
          <legend>Category</legend>
          {CATEGORIES.map((category) => (
            <label key={category}>
              <input
                type="checkbox"
                checked={selectedCategories.includes(category)}
                onChange={(event) =>
                  toggleCategory(category, (event.target as HTMLInputElement).checked)
                }
              />{" "}
              {category}
            </label>
          ))}
        </fieldset>
        <p>
          <label>
            Material{" "}
            <select
              aria-label="Material"
              value={material}
              onChange={(event) =>
                setMaterial((event.target as HTMLSelectElement).value as Material | "any")
              }
            >
              <option value="any">any</option>
              {MATERIALS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Subcategory{" "}
            <select
              aria-label="Subcategory"
              value={subcategory}
              onChange={(event) =>
                setSubcategory((event.target as HTMLSelectElement).value as Subcategory | "any")
              }
            >
              <option value="any">any</option>
              {SUBCATEGORIES.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Price band{" "}
            <select
              aria-label="Price band"
              value={priceBand}
              onChange={(event) =>
                setPriceBand((event.target as HTMLSelectElement).value as PriceBand | "any")
              }
            >
              <option value="any">any</option>
              {PRICE_BANDS.map((band) => (
                <option key={band.value} value={band.value}>
                  {band.label}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Sort by{" "}
            <select
              aria-label="Sort by"
              value={sort}
              onChange={(event) => setSort((event.target as HTMLSelectElement).value as SortOrder)}
            >
              {SORTS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Max price (yen){" "}
            <input
              aria-label="Maximum price"
              type="number"
              min="0"
              step="100"
              value={maxPrice}
              onInput={(event) => setMaxPrice((event.target as HTMLInputElement).value)}
            />
          </label>
        </p>
        <p>
          <label>
            <input
              aria-label="In stock only"
              type="checkbox"
              checked={inStockOnly}
              onChange={(event) => setInStockOnly((event.target as HTMLInputElement).checked)}
            />{" "}
            In stock only
          </label>
        </p>
        <p>
          <label>
            Name search{" "}
            <input
              aria-label="Name search"
              type="text"
              value={q}
              onInput={(event) => setQ((event.target as HTMLInputElement).value)}
            />
          </label>
        </p>
        <p>
          <label>
            Per page{" "}
            <select
              aria-label="Per page"
              value={String(perPage)}
              onChange={(event) => setPerPage(Number((event.target as HTMLSelectElement).value))}
            >
              {PAGE_SIZES.map((entry) => (
                <option key={entry} value={String(entry)}>
                  {entry}
                </option>
              ))}
            </select>
          </label>
        </p>
        <button type="submit">Apply filters</button>
      </form>
      {error !== "" ? <p role="alert">{error}</p> : null}
      <p>
        {total} product{total === 1 ? "" : "s"} found, {results.length} shown
      </p>
      <ul>
        {results.map((product) => (
          <li key={product.slug}>
            <a href={`/products/${product.slug}`}>{product.name}</a> — {product.categoryName} /{" "}
            {product.subcategoryName}, {product.material}, ¥{product.price}
          </li>
        ))}
      </ul>
      <p>
        <button type="button" disabled={page <= 1} onClick={() => void fetchPage(page - 1)}>
          Previous page
        </button>{" "}
        Page {page} of {Math.max(totalPages, 1)}{" "}
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => void fetchPage(page + 1)}
        >
          Next page
        </button>
      </p>
    </section>
  );
}

export default defineIsland(ProductFilter, { trigger: "load" });
