import { defineDeferredSessionManager } from "@kamski-js/auth";
import { createMemorySessionStore } from "@kamski-js/stores";

export const testSessionSecretSpec = {
  developmentDefault: "development-test-secret-0123456789",
  name: "SESSION_SECRET",
};

export function cookieRequest(cookie: string): Request {
  const request = new Request("http://localhost/");
  request.headers.set("cookie", cookie);
  return request;
}

export function makeDeferred() {
  return defineDeferredSessionManager<{ name: string }>({
    cookieName: "test_session",
    secret: testSessionSecretSpec,
    slidingExpiration: undefined,
    store: createMemorySessionStore<{ name: string }>(),
    ttlSeconds: 3600,
  });
}
