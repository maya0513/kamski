import { createClient } from "../.kamski/client.ts";

export function apiClient() {
  return createClient();
}

export function clearCsrfCookie(): void {
  document.cookie = "kamski_csrf=; Max-Age=0; Path=/";
}
