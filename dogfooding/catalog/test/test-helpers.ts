import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import { createCtx, type AppCtx } from "../kamski.server.ts";
import { testPlatform } from "../server/env.ts";
import productDetail from "../endpoints/product-detail.ts";
import products from "../endpoints/products.ts";
import stockAlert from "../endpoints/stock-alert.ts";

const declarations = [products, productDetail, stockAlert];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
}

export function makeCtx(env: Record<string, string | undefined> = {}): AppCtx {
  const platform = testPlatform(env);
  return { ...createCtx(platform), env: platform.env };
}

export function makeApp(): TestApp {
  const ctx = makeCtx();
  const client = createTestClient(declarations, { ctx });
  return { client, ctx, dispatch: client.dispatch };
}

export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: TestRequestOptions = {},
): Promise<Response> {
  return app.client.request(method, path, options);
}
