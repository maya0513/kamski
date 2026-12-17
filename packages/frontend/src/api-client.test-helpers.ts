import {
  createApiClient,
  type ApiClientOptions,
  type ApiFetch,
  type ApiRouteData,
} from "./client/api-client.ts";
import type { LooseClient } from "../../../scripts/test-helpers/api-client-helpers.ts";

export type { LooseClient } from "../../../scripts/test-helpers/api-client-helpers.ts";

export interface Captured {
  url: string;
  init: RequestInit;
}

export function stubFetch(response: Response): { fetch: ApiFetch; calls: Captured[] } {
  const calls: Captured[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ init, url });
      await Promise.resolve();
      return response;
    },
  };
}

export function jsonResponse(status: number, value: unknown): Response {
  return Response.json(value, { status });
}

export function makeClient(
  routes: readonly ApiRouteData[],
  options?: ApiClientOptions,
): LooseClient {
  const client: unknown = createApiClient(routes, options);
  return client as LooseClient;
}

export function makeCapturedClient(
  routes: readonly ApiRouteData[],
  options?: ApiClientOptions,
): { client: LooseClient; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchStub: ApiFetch =
    options?.fetch ??
    (async (url, init) => {
      calls.push({ init, url });
      await Promise.resolve();
      return Response.json({}, { status: 200 });
    });
  const client: unknown = createApiClient(routes, { ...options, fetch: fetchStub });
  return { calls, client: client as LooseClient };
}
