import type { RateLimitStore } from "@kamski-js/stores";
import { isStoreScope, registerGuardedStore } from "@kamski-js/core/internal";
import type { InputOf, InputSpec } from "./endpoint.ts";

export interface RateLimitKeyInfo {
  clientIp: string | undefined;
}

export type RateLimitKey<S extends InputSpec, Ctx> =
  | "ip"
  | "session"
  | ((input: InputOf<S>, ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string);

export type RateLimitMissingIp = "reject" | "shared";

interface RateLimitDeclarationBase<S extends InputSpec, Ctx> {
  count?: "failures" | "requests" | undefined;
  key: RateLimitKey<S, Ctx>;
  limit: number;
  resetOnSuccess?: boolean | undefined;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export type RateLimitDeclaration<S extends InputSpec, Ctx> =
  | (RateLimitDeclarationBase<S, Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp })
  | (RateLimitDeclarationBase<S, Ctx> & {
      key: Exclude<RateLimitKey<S, Ctx>, "ip">;
      onMissingIp?: never;
    });

export interface RuntimeRateLimit {
  count: "failures" | "requests";
  index: number;
  key: unknown;
  keyKind: "custom" | "ip" | "session";
  limit: number;
  onMissingIp: RateLimitMissingIp | undefined;
  resetOnSuccess: boolean;
  sessionIndex: number;
  store: unknown;
  windowMs: number;
  windowSeconds: number;
}

const DECLARATION_KEYS = new Set([
  "count",
  "key",
  "limit",
  "onMissingIp",
  "resetOnSuccess",
  "store",
  "windowSeconds",
]);
const STORE_METHODS = ["consume", "peek", "record", "reset"] as const;

export function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isRateLimitStore(value: unknown): value is RateLimitStore {
  return (
    isObjectLike(value) &&
    STORE_METHODS.every((method) => typeof value[method] === "function") &&
    isStoreScope(value.scope)
  );
}

function subject(index: number): string {
  return `rateLimits[${index}]`;
}

function assertLimitField(value: Record<string, unknown>, context: string, index: number): number {
  const { limit } = value;
  if (typeof limit !== "number") {
    throw new TypeError(
      `${context} declares ${subject(index)}.limit ${String(limit)}: the limit is a positive integer`,
    );
  }
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(
      `${context} declares ${subject(index)}.limit ${String(limit)}: the limit is a positive integer`,
    );
  }
  return limit;
}

function assertWindowField(value: Record<string, unknown>, context: string, index: number): number {
  const { windowSeconds } = value;
  if (typeof windowSeconds !== "number") {
    throw new TypeError(
      `${context} declares ${subject(index)}.windowSeconds ${String(windowSeconds)}: the window is a positive number of seconds`,
    );
  }
  if (!Number.isFinite(windowSeconds) || Math.round(windowSeconds * 1000) < 1) {
    throw new Error(
      `${context} declares ${subject(index)}.windowSeconds ${String(windowSeconds)}: the window is a positive number of seconds`,
    );
  }
  return windowSeconds;
}

function assertKeyField(
  value: Record<string, unknown>,
  context: string,
  index: number,
): RuntimeRateLimit["keyKind"] {
  const { key } = value;
  if (key === "ip" || key === "session") {
    return key;
  }
  if (typeof key === "function") {
    return "custom";
  }
  if (typeof key !== "string") {
    throw new TypeError(
      `${context} declares ${subject(index)}.key outside "ip", "session", and a key function`,
    );
  }
  throw new Error(
    `${context} declares ${subject(index)}.key outside "ip", "session", and a key function`,
  );
}

function assertMissingIpField(
  value: Record<string, unknown>,
  declared: string,
  keyKind: RuntimeRateLimit["keyKind"],
): RateLimitMissingIp | undefined {
  const { onMissingIp } = value;
  if (keyKind !== "ip") {
    if (onMissingIp !== undefined) {
      throw new Error(
        `${declared}.onMissingIp beside a key that is not "ip": onMissingIp belongs to key: "ip", and a key function receives info.clientIp as possibly undefined and decides itself`,
      );
    }
    return undefined;
  }
  if (onMissingIp === undefined) {
    throw new Error(
      `${declared} with key "ip" without onMissingIp: declare onMissingIp: "reject" to refuse requests whose client ip is unknown, or onMissingIp: "shared" to count them in one shared bucket`,
    );
  }
  if (typeof onMissingIp !== "string") {
    throw new TypeError(`${declared}.onMissingIp outside "reject" and "shared"`);
  }
  if (onMissingIp !== "reject" && onMissingIp !== "shared") {
    throw new Error(`${declared}.onMissingIp outside "reject" and "shared"`);
  }
  return onMissingIp;
}

function assertCountFields(
  value: Record<string, unknown>,
  context: string,
  index: number,
): { count: RuntimeRateLimit["count"]; resetOnSuccess: boolean } {
  const { count, resetOnSuccess } = value;
  if (count !== undefined && typeof count !== "string") {
    throw new TypeError(
      `${context} declares ${subject(index)}.count outside "requests" and "failures"`,
    );
  }
  if (count !== undefined && count !== "failures" && count !== "requests") {
    throw new Error(
      `${context} declares ${subject(index)}.count outside "requests" and "failures"`,
    );
  }
  if (resetOnSuccess !== undefined && typeof resetOnSuccess !== "boolean") {
    throw new TypeError(`${context} declares ${subject(index)}.resetOnSuccess as a non-boolean`);
  }
  if (resetOnSuccess === true && count !== "failures") {
    throw new Error(
      `${context} declares ${subject(index)}.resetOnSuccess beside request counting: resetOnSuccess belongs to count: "failures"`,
    );
  }
  return { count: count ?? "requests", resetOnSuccess: resetOnSuccess ?? false };
}

function assertRateLimitDeclaration(
  value: unknown,
  context: string,
  index: number,
): RuntimeRateLimit {
  if (!isObjectLike(value)) {
    throw new TypeError(
      `${context} declares ${subject(index)} as a non-object: declare limit, windowSeconds, key, and store`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!DECLARATION_KEYS.has(key)) {
      throw new Error(
        `${context} declares ${subject(index)} with an unknown field "${key}": known fields are ${[...DECLARATION_KEYS].join(", ")}`,
      );
    }
  }
  const limit = assertLimitField(value, context, index),
    windowSeconds = assertWindowField(value, context, index),
    keyKind = assertKeyField(value, context, index),
    onMissingIp = assertMissingIpField(value, `${context} declares ${subject(index)}`, keyKind),
    { count, resetOnSuccess } = assertCountFields(value, context, index),
    { key, store } = value;
  if (typeof store !== "function" && !isRateLimitStore(store)) {
    throw new TypeError(
      `${context} declares ${subject(index)}.store outside a rate limit store declaring scope "process", "host", or "shared" and a function returning one from ctx`,
    );
  }
  if (typeof store !== "function") {
    registerGuardedStore("rate limit store", `${context} ${subject(index)}`, store.scope);
  }
  return Object.freeze({
    count,
    index,
    key,
    keyKind,
    limit,
    onMissingIp,
    resetOnSuccess,
    sessionIndex: -1,
    store,
    windowMs: Math.round(windowSeconds * 1000),
    windowSeconds,
  });
}

export function assertRateLimitDeclarations(
  value: unknown,
  context: string,
): readonly RuntimeRateLimit[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new TypeError(
      `${context} declares rateLimits as a non-array: declare rateLimits as an array of rate limit declarations, one per independent limit`,
    );
  }
  if (value.length === 0) {
    throw new Error(
      `${context} declares rateLimits as an empty array: declare at least one rate limit, or omit rateLimits`,
    );
  }
  return Object.freeze(
    value.map((declaration, index) => assertRateLimitDeclaration(declaration, context, index)),
  );
}
