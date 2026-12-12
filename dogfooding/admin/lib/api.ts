import { createClient } from "../.kamski/client.ts";

export const CSRF_COOKIE_NAME = "__Host-kamski_csrf";

export function apiClient() {
  return createClient({ csrfCookieName: CSRF_COOKIE_NAME });
}
