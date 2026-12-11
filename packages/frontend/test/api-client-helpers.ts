import {
  createApiClient,
  type ApiClientOptions,
  type ApiFetch,
  type ApiRequestInput,
  type ApiRouteData,
  type SseSubscription,
} from "../src/client/api-client.ts";

export interface Captured {
  url: string;
  init: RequestInit;
}

export interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
  subscribe(
    key: string,
    handlers: Record<string, unknown>,
    input?: ApiRequestInput,
  ): SseSubscription;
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
