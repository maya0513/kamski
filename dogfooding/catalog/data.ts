import { getCollection, type Entry } from "./.kamski/content.ts";

export type Category = Entry<"products">["data"]["category"];
export type Material = Entry<"products">["data"]["material"];

export interface Product {
  slug: string;
  name: string;
  category: Category;
  material: Material;
  price: number;
  stock: number;
  rating: number;
  featured: boolean;
  description: string;
  image: string;
}

export const products: Product[] = getCollection("products")
  .toSorted((a, b) => a.data.position - b.data.position)
  .map((entry) => ({
    slug: entry.id,
    name: entry.data.name,
    category: entry.data.category,
    material: entry.data.material,
    price: entry.data.price,
    stock: entry.data.stock,
    rating: entry.data.rating,
    featured: entry.data.featured,
    description: entry.data.description,
    image: entry.data.image,
  }));
