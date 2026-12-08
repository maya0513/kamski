import { createClient } from "../.kamski/client.ts";

export function readCsrfToken(): string | null {
  return sessionStorage.getItem("saurus-csrf");
}

export function writeCsrfToken(token: string): void {
  sessionStorage.setItem("saurus-csrf", token);
}

export function clearCsrfToken(): void {
  sessionStorage.removeItem("saurus-csrf");
}

export function apiClient() {
  const token = readCsrfToken();
  if (token === null) {
    return createClient();
  }
  return createClient({ headers: { "x-csrf-token": token } });
}
