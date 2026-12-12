import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import type { Inputs } from "../.kamski/client.ts";
import {
  PRICE_BANDS,
  type Category,
  type Material,
  type PriceBand,
  type Product,
  type SortOrder,
  type Subcategory,
} from "../data.ts";
import { apiClient } from "../lib/api.ts";

type ProductQuery = Inputs["GET /api/products"]["query"];

export interface ProductFilterProps {
  products: Product[];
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
const SORTS: { value: SortOrder; label: string }[] = [
  { label: "Featured", value: "featured" },
  { label: "Price, low to high", value: "price-asc" },
  { label: "Price, high to low", value: "price-desc" },
  { label: "Highest rated", value: "rating" },
  { label: "Name", value: "name" },
];

export function ProductFilter(props: ProductFilterProps) {
  const [selectedCategories, setSelectedCategories] = useState<Category[]>([]);
  const [material, setMaterial] = useState<Material | "any">("any");
  const [subcategory, setSubcategory] = useState<Subcategory | "any">("any");
  const [priceBand, setPriceBand] = useState<PriceBand | "any">("any");
  const [sort, setSort] = useState<SortOrder>("featured");
  const [maxPrice, setMaxPrice] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Product[]>(props.products);
  const [error, setError] = useState("");

  const toggleCategory = (category: Category, checked: boolean): void => {
    setSelectedCategories((current) =>
      checked ? [...current, category] : current.filter((entry) => entry !== category),
    );
  };

  const apply = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const query: ProductQuery = {};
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
      const output = await apiClient().request("GET /api/products", { query });
      setResults(output.items);
      setError("");
    } catch {
      setError("The catalog search failed. Please try again.");
    }
  };

  return (
    <section>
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
        <button type="submit">Apply filters</button>
      </form>
      {error !== "" ? <p role="alert">{error}</p> : null}
      <p>
        {results.length} product{results.length === 1 ? "" : "s"} shown
      </p>
      <ul>
        {results.map((product) => (
          <li key={product.slug}>
            <a href={`/products/${product.slug}`}>{product.name}</a> — {product.categoryName} /{" "}
            {product.subcategoryName}, {product.material}, ¥{product.price}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default defineIsland(ProductFilter, { trigger: "load" });
