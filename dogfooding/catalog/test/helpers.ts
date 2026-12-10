import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import type { LoadContext } from "@kamski-js/frontend";
import { createCtx, type AppCtx } from "../kamski.server.ts";
import productDetail from "../endpoints/product-detail.ts";
import products from "../endpoints/products.ts";

const declarations = [products, productDetail];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
}

export function makeApp(): TestApp {
  const ctx = createCtx();
  const client = createTestClient(declarations, { ctx });
  return { client, ctx };
}

export function loadContext(partial: {
  ctx: AppCtx;
  params?: Record<string, string>;
}): LoadContext<AppCtx> {
  return {
    ctx: partial.ctx,
    params: partial.params ?? {},
    request: new Request("http://localhost/"),
  };
}

export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: TestRequestOptions = {},
): Promise<Response> {
  return app.client.request(method, path, options);
}
