import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import type { LoadContext } from "@kamski-js/frontend";
import boardEvents from "../endpoints/board-events.ts";
import displayName from "../endpoints/display-name.ts";
import { createCtx, type AppCtx } from "../kamski.server.ts";

const declarations = [boardEvents, displayName];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
}

export function makeApp(): TestApp {
  const ctx = createCtx();
  const client = createTestClient(declarations, { ctx });
  return { client, ctx, dispatch: client.dispatch };
}

export function loadContext(partial: {
  ctx: AppCtx;
  params?: Record<string, string>;
  request?: Request;
}): LoadContext<AppCtx> {
  return {
    ctx: partial.ctx,
    params: partial.params ?? {},
    request: partial.request ?? new Request("http://localhost/"),
  };
}

export type CallOptions = TestRequestOptions;

export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<Response> {
  return app.client.request(method, path, options);
}

export async function saveDisplayName(app: TestApp, name: string): Promise<string> {
  const response = await call(app, "POST", "/api/display-name", { body: { displayName: name } });
  if (response.status !== 200) {
    throw new Error(`display name save failed with status ${response.status}`);
  }
  const setCookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("live_board_session="));
  if (setCookie === undefined) {
    throw new Error("display name response did not set the session cookie");
  }
  return setCookie.split(";")[0] as string;
}

export function cookieRequest(path: string, cookie: string): Request {
  const request = new Request(`http://localhost${path}`);
  request.headers.set("cookie", cookie);
  return request;
}
