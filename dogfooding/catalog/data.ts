import { getCollection, type Entry } from "#kamski/content";

export type Category = "kitchen" | "lighting" | "furniture" | "textiles" | "decor";
export type Subcategory =
  | "cookware"
  | "tableware"
  | "table-lamps"
  | "floor-lamps"
  | "tables"
  | "storage"
  | "soft-furnishings"
  | "curtains"
  | "vases"
  | "objects";
export type Material = Entry<"products">["data"]["material"];
export type CategoryEntry = Entry<"categories">;

export interface Product {
  slug: string;
  name: string;
  category: Category;
  subcategory: Subcategory;
  categoryName: string;
  subcategoryName: string;
  material: Material;
  price: number;
  stock: number;
  rating: number;
  featured: boolean;
  description: string;
  image: string;
}

const categoryById = new Map(getCollection("categories").map((entry) => [entry.id, entry]));

const seedProducts: Product[] = getCollection("products")
  .toSorted((a, b) => a.data.position - b.data.position)
  .map((entry) => {
    const subcategory = categoryById.get(entry.data.category.id) as CategoryEntry;
    const category = categoryById.get(
      (subcategory.data.parent as { id: string }).id,
    ) as CategoryEntry;
    return {
      slug: entry.id,
      name: entry.data.name,
      category: category.id as Category,
      subcategory: subcategory.id as Subcategory,
      categoryName: category.data.name,
      subcategoryName: subcategory.data.name,
      material: entry.data.material,
      price: entry.data.price,
      stock: entry.data.stock,
      rating: entry.data.rating,
      featured: entry.data.featured,
      description: entry.data.description,
      image: entry.data.image,
    };
  });

const FINISHES = [
  "Amber",
  "Charcoal",
  "Cream",
  "Forest",
  "Indigo",
  "Ivory",
  "Ochre",
  "Sage",
  "Slate",
  "Terracotta",
];
const PATTERNS = ["Plain", "Ribbed", "Speckled", "Striped"];
const SIZES = [
  { factor: 0.8, label: "small", slug: "small" },
  { factor: 1, label: "medium", slug: "medium" },
  { factor: 1.25, label: "large", slug: "large" },
  { factor: 1.5, label: "extra large", slug: "extra-large" },
];

function variantHash(seedIndex: number, variantIndex: number, salt: number): number {
  let hash =
    Math.imul(seedIndex + 1, 374761393) ^
    Math.imul(variantIndex + 1, 668265263) ^
    Math.imul(salt + 1, 2246822519);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return (hash ^ (hash >>> 16)) >>> 0;
}

function variantsOf(seed: Product, seedIndex: number): Product[] {
  const variants: Product[] = [];
  let variantIndex = 0;
  for (const finish of FINISHES) {
    for (const pattern of PATTERNS) {
      for (const size of SIZES) {
        const stockRoll = variantHash(seedIndex, variantIndex, 0);
        const priceJitter = 0.94 + (variantHash(seedIndex, variantIndex, 2) % 7) * 0.02;
        variants.push({
          ...seed,
          description: `${seed.description} This variant is finished in ${finish.toLowerCase()} with a ${pattern.toLowerCase()} surface, in the ${size.label} size.`,
          featured: false,
          name: `${seed.name} — ${finish}, ${pattern.toLowerCase()}, ${size.label}`,
          price: Math.round((seed.price * size.factor * priceJitter) / 100) * 100,
          rating: (38 + (variantHash(seedIndex, variantIndex, 1) % 13)) / 10,
          slug: `${seed.slug}-${finish.toLowerCase()}-${pattern.toLowerCase()}-${size.slug}`,
          stock: stockRoll % 9 === 0 ? 0 : (stockRoll % 60) + 1,
        });
        variantIndex += 1;
      }
    }
  }
  return variants;
}

export const products: Product[] = [
  ...seedProducts,
  ...seedProducts.flatMap((seed, seedIndex) => variantsOf(seed, seedIndex)),
];

export interface CategoryNode {
  entry: CategoryEntry;
  children: CategoryEntry[];
  count: number;
}

export function sortedCategories(): CategoryEntry[] {
  return [...getCollection("categories")].sort(
    (a, b) => a.data.position - b.data.position || a.data.name.localeCompare(b.data.name),
  );
}

export function categoryTree(catalog: Product[]): CategoryNode[] {
  const all = sortedCategories();
  return all
    .filter((entry) => entry.data.parent === undefined)
    .map((entry) => ({
      children: all.filter((child) => child.data.parent?.id === entry.id),
      count: catalog.filter((product) => product.category === entry.id).length,
      entry,
    }));
}

export interface CategoryTrail {
  entry: CategoryEntry;
  parent: CategoryEntry | undefined;
  children: CategoryEntry[];
}

export function categoryTrail(slug: string): CategoryTrail | undefined {
  const entry = categoryById.get(slug);
  if (entry === undefined) {
    return undefined;
  }
  const all = sortedCategories();
  return {
    children: all.filter((child) => child.data.parent?.id === entry.id),
    entry,
    parent: entry.data.parent === undefined ? undefined : categoryById.get(entry.data.parent.id),
  };
}

export function productsInCategory(catalog: Product[], slug: string): Product[] {
  return catalog.filter((product) => product.category === slug || product.subcategory === slug);
}

export type PriceBand = "under-5000" | "5000-9999" | "10000-19999" | "20000-plus";
export type SortOrder = "featured" | "price-asc" | "price-desc" | "rating" | "name";

export const PRICE_BANDS: { value: PriceBand; label: string }[] = [
  { label: "Under ¥5,000", value: "under-5000" },
  { label: "¥5,000 to ¥9,999", value: "5000-9999" },
  { label: "¥10,000 to ¥19,999", value: "10000-19999" },
  { label: "¥20,000 and over", value: "20000-plus" },
];

export function priceBandOf(price: number): PriceBand {
  if (price < 5000) {
    return "under-5000";
  }
  if (price < 10000) {
    return "5000-9999";
  }
  if (price < 20000) {
    return "10000-19999";
  }
  return "20000-plus";
}

export function sortProducts(catalog: Product[], sort: SortOrder): Product[] {
  const sorted = [...catalog];
  switch (sort) {
    case "price-asc":
      return sorted.sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
    case "price-desc":
      return sorted.sort((a, b) => b.price - a.price || a.slug.localeCompare(b.slug));
    case "rating":
      return sorted.sort((a, b) => b.rating - a.rating || a.slug.localeCompare(b.slug));
    case "name":
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
    case "featured":
      return sorted;
  }
}

export interface ProductQuery {
  category?: Category[] | undefined;
  subcategory?: Subcategory | undefined;
  material?: Material | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  priceBand?: PriceBand | undefined;
  inStock?: boolean | undefined;
  q?: string | undefined;
  sort?: SortOrder | undefined;
}

export function filterProducts(catalog: Product[], query: ProductQuery): Product[] {
  const items = catalog.filter((product) => {
    if (query.category !== undefined && !query.category.includes(product.category)) {
      return false;
    }
    if (query.subcategory !== undefined && product.subcategory !== query.subcategory) {
      return false;
    }
    if (query.material !== undefined && product.material !== query.material) {
      return false;
    }
    if (query.minPrice !== undefined && product.price < query.minPrice) {
      return false;
    }
    if (query.maxPrice !== undefined && product.price > query.maxPrice) {
      return false;
    }
    if (query.priceBand !== undefined && priceBandOf(product.price) !== query.priceBand) {
      return false;
    }
    if (query.inStock === true && product.stock === 0) {
      return false;
    }
    if (query.q !== undefined && !product.name.toLowerCase().includes(query.q.toLowerCase())) {
      return false;
    }
    return true;
  });
  return sortProducts(items, query.sort ?? "featured");
}

export const PRODUCTS_PER_PAGE = 24;
export const CATEGORY_PER_PAGE = 48;

export interface ProductPage {
  items: Product[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export function paginateProducts(catalog: Product[], page: number, perPage: number): ProductPage {
  const start = (page - 1) * perPage;
  return {
    items: catalog.slice(start, start + perPage),
    page,
    perPage,
    total: catalog.length,
    totalPages: Math.ceil(catalog.length / perPage),
  };
}

export function categoryPage(catalog: Product[], slug: string, page: number): ProductPage {
  return paginateProducts(productsInCategory(catalog, slug), page, CATEGORY_PER_PAGE);
}
