import { defineServer, mutable } from "@kamski-js/frontend";
import { products, type Product } from "./data.ts";

export interface StockAlert {
  email: string;
  slug: string;
}

export interface AppCtx {
  products: Product[];
  stockAlerts: StockAlert[];
}

export function createCtx(): AppCtx {
  return {
    products: products.map((product) => ({ ...product })),
    stockAlerts: mutable<StockAlert[]>([]),
  };
}

export default defineServer<AppCtx>({ createCtx });
