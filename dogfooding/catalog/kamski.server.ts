import { defineServer, mutable, type ServerPlatform } from "@kamski-js/frontend";
import { products, type Product } from "./data.ts";
import { appEnv, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

export interface StockAlert {
  email: string;
  slug: string;
}

export interface AppCtx {
  env: AppEnv;
  products: Product[];
  stockAlerts: StockAlert[];
}

export function createCtx(
  _platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<AppCtx, "env"> {
  return {
    products: products.map((product) => ({ ...product })),
    stockAlerts: mutable<StockAlert[]>([]),
  };
}

export default defineServer<AppCtx, typeof appEnv.shape>({ createCtx, env: appEnv });
