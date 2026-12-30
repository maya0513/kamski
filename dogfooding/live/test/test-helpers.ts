import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import boardEvents from "../endpoints/board-events.ts";
import boardSnapshot from "../endpoints/board-snapshot.ts";
import channelEvents from "../endpoints/channel-events.ts";
import displayName from "../endpoints/display-name.ts";
import { createCtx, type AppCtx } from "../kamski.server.ts";
import { testPlatform } from "../server/env.ts";

const declarations = [boardEvents, boardSnapshot, channelEvents, displayName];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
  dispatch(request: Request): Promise<Response>;
}

export function makeCtx(
  env: Record<string, string | undefined> = {},
  options: { production?: boolean } = {},
): AppCtx {
  const platform = testPlatform(env, options);
  return { ...createCtx(platform), env: platform.env };
}

export function makeApp(): TestApp {
  const ctx = makeCtx();
  const client = createTestClient(declarations, { ctx });
  return { client, ctx, dispatch: client.dispatch };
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
  const session = app.client.cookieValue("live_board_session");
  if (session === undefined) {
    throw new Error("display name response did not set the session cookie");
  }
  return `live_board_session=${session}`;
}

export function cookieRequest(path: string, cookie: string): Request {
  const request = new Request(`http://localhost${path}`);
  request.headers.set("cookie", cookie);
  return request;
}
