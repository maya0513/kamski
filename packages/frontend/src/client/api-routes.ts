import { isDeclaredApiError } from "./api-error.ts";
import type { ApiRouteData } from "./api-types.ts";

export function indexApiRoutes<T>(
  routes: readonly ApiRouteData[],
  prepare: (route: ApiRouteData) => T,
): (key: string) => T {
  const byKey = new Map<string, T>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(
        `duplicate endpoint key ${JSON.stringify(route.key)}: endpoint keys are unique, so each endpoint declares its own key`,
      );
    }
    byKey.set(route.key, prepare(route));
  }
  return (key: string): T => {
    const prepared = byKey.get(key);
    if (prepared === undefined) {
      throw new Error(
        `unknown endpoint key ${JSON.stringify(key)}: declared endpoint keys are ${[...byKey.keys()].join(", ")}`,
      );
    }
    return prepared;
  };
}

export function assertFormControlsAvailable(route: ApiRouteData, key: string): void {
  if (route.webhook === true) {
    throw new Error(
      `endpoint ${key} is a signed webhook endpoint: the provider signs deliveries with a server secret, so the generated client cannot call it or build a form for it; declare a separate endpoint for browser use`,
    );
  }
  if (route.formUnavailable === true) {
    throw new Error(
      `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
    );
  }
}

export function isDeclaredErrorForKey(key: string, error: unknown): boolean {
  return isDeclaredApiError(error) && error.key === key;
}
