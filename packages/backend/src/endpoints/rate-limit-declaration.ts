import { isStoreScope, registerGuardedStore } from "@kamski-js/core/internal";
import type { RateLimitStore } from "@kamski-js/stores";
import type { RateLimitDeclaration } from "./endpoint-options.ts";
import { assertKnownFields, isRecordValue } from "./declaration-checks-schema.ts";

export interface RuntimeRateLimit {
  count: "failures" | "requests";
  index: number;
  key: RateLimitDeclaration["key"];
  limit: number;
  onMissingIp?: "reject" | "shared";
  resetOnSuccess: boolean;
  sessionIndex: number;
  store: RateLimitDeclaration["store"];
  windowMs: number;
  windowSeconds: number;
}

export function isRateLimitStore(value: unknown): value is RateLimitStore {
  if (!isRecordValue(value) || !isStoreScope(value.scope)) {
    return false;
  }
  return ["consume", "peek", "record", "reset"].every(
    (method) => typeof value[method] === "function",
  );
}

export function assertRateLimitDeclarations(
  declaration: unknown,
  context: string,
): RuntimeRateLimit[] | undefined {
  if (declaration === undefined) {
    return undefined;
  }
  if (!Array.isArray(declaration)) {
    throw new TypeError(`${context} declares rateLimits as a non-array`);
  }
  if (declaration.length === 0) {
    throw new Error(
      `${context} declares rateLimits as an empty array: declare at least one limit or omit rateLimits`,
    );
  }
  return declaration.map((entry, index) => assertRateLimitDeclaration(entry, index, context));
}

function assertRateLimitDeclaration(
  entry: unknown,
  index: number,
  context: string,
): RuntimeRateLimit {
  const subject = `rateLimits[${index}]`;
  if (!isRecordValue(entry)) {
    throw new TypeError(`${context} declares ${subject} as a non-object`);
  }
  assertKnownFields(
    entry,
    ["count", "key", "limit", "onMissingIp", "resetOnSuccess", "store", "windowSeconds"],
    `${context} declares ${subject}`,
  );
  if (typeof entry.limit !== "number" || !Number.isInteger(entry.limit) || entry.limit < 1) {
    const message = `${context} declares ${subject}.limit ${String(entry.limit)}: the limit is a positive integer`;
    if (typeof entry.limit !== "number") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  if (
    typeof entry.windowSeconds !== "number" ||
    !Number.isFinite(entry.windowSeconds) ||
    entry.windowSeconds <= 0
  ) {
    const message = `${context} declares ${subject}.windowSeconds ${String(entry.windowSeconds)}: the window is a positive number of seconds`;
    if (typeof entry.windowSeconds !== "number") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const windowMs = Math.round(entry.windowSeconds * 1000);
  if (windowMs < 1) {
    throw new Error(
      `${context} declares ${subject}.windowSeconds ${entry.windowSeconds}: the window is a positive number of seconds`,
    );
  }
  if (entry.key !== "ip" && entry.key !== "session" && typeof entry.key !== "function") {
    const message = `${context} declares ${subject}.key outside "ip", "session", and a key function`;
    if (typeof entry.key !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  if (entry.count !== undefined && entry.count !== "requests" && entry.count !== "failures") {
    const message = `${context} declares ${subject}.count outside "requests" and "failures"`;
    if (typeof entry.count !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const count = entry.count === "failures" ? "failures" : "requests";
  if (entry.resetOnSuccess !== undefined && typeof entry.resetOnSuccess !== "boolean") {
    throw new TypeError(`${context} declares ${subject}.resetOnSuccess as a non-boolean`);
  }
  if (entry.resetOnSuccess === true && count !== "failures") {
    throw new Error(
      `${context} declares ${subject}.resetOnSuccess beside count "requests": resetOnSuccess belongs to a failures limit`,
    );
  }
  if (entry.key === "ip") {
    if (entry.onMissingIp === undefined) {
      throw new Error(
        `${context} declares ${subject} with key "ip" without onMissingIp: declare "reject" or "shared" for a request whose client ip is unknown`,
      );
    }
    if (entry.onMissingIp !== "reject" && entry.onMissingIp !== "shared") {
      const message = `${context} declares ${subject}.onMissingIp outside "reject" and "shared"`;
      if (typeof entry.onMissingIp !== "string") {
        throw new TypeError(message);
      }
      throw new Error(message);
    }
  } else if (entry.onMissingIp !== undefined) {
    throw new Error(
      `${context} declares ${subject}.onMissingIp beside a key that is not "ip": onMissingIp belongs to an ip key`,
    );
  }
  if (typeof entry.store !== "function" && !isRateLimitStore(entry.store)) {
    throw new TypeError(
      `${context} declares ${subject}.store outside a rate limit store declaring scope "process", "host", or "shared"`,
    );
  }
  if (isRateLimitStore(entry.store)) {
    registerGuardedStore("rate limit store", `${context} ${subject}`, entry.store.scope);
  }
  return {
    count,
    index,
    key: entry.key as RateLimitDeclaration["key"],
    limit: entry.limit,
    ...(entry.onMissingIp === undefined ? {} : { onMissingIp: entry.onMissingIp }),
    resetOnSuccess: entry.resetOnSuccess === true,
    sessionIndex: -1,
    store: entry.store as RateLimitDeclaration["store"],
    windowMs,
    windowSeconds: entry.windowSeconds,
  };
}
