import { createContext } from "preact";
import { useContext } from "preact/hooks";

export type ClientEnvValues = Record<string, unknown>;

export const ClientEnvContext = createContext<ClientEnvValues | null>(null);

let cached: ClientEnvValues | null = null;

export function readClientEnvValues(): ClientEnvValues {
  if (cached !== null) {
    return cached;
  }
  let values: ClientEnvValues = {};
  if (typeof document !== "undefined") {
    const script = document.querySelector("script[data-kamski-env]");
    if (script !== null && script.textContent !== "") {
      try {
        const parsed: unknown = JSON.parse(script.textContent);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          values = Object.fromEntries(Object.entries(parsed));
        }
      } catch {
        values = {};
      }
    }
  }
  cached = Object.freeze(values);
  return cached;
}

export function useClientEnvValues(): ClientEnvValues {
  return useContext(ClientEnvContext) ?? readClientEnvValues();
}

export function resetClientEnvCache(): void {
  cached = null;
}
