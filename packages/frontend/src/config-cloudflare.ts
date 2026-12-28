import { assertKnownKeys, isRecord } from "./config-helpers.ts";

export interface CloudflareConfig {
  d1Bindings?: string[] | undefined;
  kvBindings?: string[] | undefined;
  queueBindings?: string[] | undefined;
  r2Bindings?: string[] | undefined;
}

const BINDING_LISTS = ["kvBindings", "d1Bindings", "queueBindings", "r2Bindings"] as const;
const BINDING_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const RESERVED_BINDINGS = new Set(["ASSETS", "__proto__"]);

export function validateCloudflareConfig(value: unknown): CloudflareConfig {
  if (!isRecord(value)) {
    throw new TypeError("cloudflare must be an object");
  }
  if (Object.hasOwn(value, "crons")) {
    throw new Error(
      "cloudflare.crons is no longer declared in kamski.config.ts: declare schedules with defineJobs in the server declaration",
    );
  }
  assertKnownKeys(value, BINDING_LISTS, "cloudflare");
  const cloudflare: CloudflareConfig = {},
    declared = new Map<string, string>();
  for (const list of BINDING_LISTS) {
    const entries = value[list];
    if (entries !== undefined) {
      if (!Array.isArray(entries)) {
        throw new TypeError(`cloudflare.${list} must be an array`);
      }
      const names: string[] = [];
      for (const entry of entries) {
        if (typeof entry !== "string" || !BINDING_NAME.test(entry)) {
          throw new TypeError(
            `cloudflare.${list} entries must be binding names such as "PAGE_CACHE": ${String(entry)}`,
          );
        }
        if (RESERVED_BINDINGS.has(entry)) {
          throw new Error(`cloudflare.${list} must not contain ${entry}`);
        }
        if (names.includes(entry)) {
          throw new Error(`cloudflare.${list} contains a duplicate: ${entry}`);
        }
        const other = declared.get(entry);
        if (other !== undefined) {
          throw new Error(
            `cloudflare.${list} contains a name also declared in another cloudflare binding list: ${entry}`,
          );
        }
        declared.set(entry, list);
        names.push(entry);
      }
      cloudflare[list] = names;
    }
  }
  return cloudflare;
}
