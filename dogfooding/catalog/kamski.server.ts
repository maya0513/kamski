import { defineServer } from "@kamski-js/frontend";
import { products, type Product } from "./data.ts";

export interface AppCtx {
  products: Product[];
}

export function createCtx(): AppCtx {
  return {
    products: products.map((product) => ({ ...product })),
  };
}

export default defineServer<AppCtx>({ createCtx });
