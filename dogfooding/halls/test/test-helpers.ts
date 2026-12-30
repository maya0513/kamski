import {
  createTestClient,
  type TestClient,
  type TestRequestOptions,
} from "@kamski-js/backend/testing";
import { currentPageCacheStore } from "#kamski/page-cache";
import booking from "../endpoints/booking.ts";
import bookings from "../endpoints/bookings.ts";
import cancelBooking from "../endpoints/cancel-booking.ts";
import createBooking from "../endpoints/create-booking.ts";
import hall from "../endpoints/hall.ts";
import halls from "../endpoints/halls.ts";
import login from "../endpoints/login.ts";
import logout from "../endpoints/logout.ts";
import { createCtx, type AppCtx } from "../kamski.server.ts";
import { testPlatform } from "../server/env.ts";

const declarations = [halls, hall, bookings, booking, createBooking, cancelBooking, login, logout];

export interface TestApp {
  ctx: AppCtx;
  client: TestClient;
}

async function invalidateCache(tags: readonly string[]): Promise<void> {
  await currentPageCacheStore().invalidateTags(tags);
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
  const client = createTestClient(declarations, { ctx, invalidateCache });
  return { client, ctx };
}

export async function call(
  app: TestApp,
  method: string,
  path: string,
  options: TestRequestOptions = {},
): Promise<Response> {
  return app.client.request(method, path, options);
}

export interface SignedIn {
  cookie: string;
  csrf: string;
  response: Response;
}

export async function signIn(app: TestApp, email: string, password: string): Promise<SignedIn> {
  app.client.clearCookies();
  const response = await call(app, "POST", "/api/login", { body: { email, password } });
  const session = app.client.cookieValue("community_halls_session"),
    csrf = app.client.cookieValue("kamski_csrf");
  return {
    cookie: session === undefined ? "" : `community_halls_session=${session}`,
    csrf: csrf ?? "",
    response,
  };
}
