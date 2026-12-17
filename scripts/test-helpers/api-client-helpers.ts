import type {
  ApiRequestInput,
  SseSubscription,
} from "../../packages/frontend/src/client/api-client.ts";

export interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
  subscribe(
    key: string,
    handlers: Record<string, unknown>,
    input?: ApiRequestInput,
  ): SseSubscription;
}
