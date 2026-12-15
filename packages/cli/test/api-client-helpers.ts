import type { ApiRequestInput, SseSubscription } from "@kamski-js/frontend/client";

export interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
  subscribe(
    key: string,
    handlers: Record<string, unknown>,
    input?: ApiRequestInput,
  ): SseSubscription;
}
