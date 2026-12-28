import {
  defineEndpoint,
  type Endpoint,
  type InputSpec,
  type RateLimitDeclaration,
} from "@kamski-js/backend";
import type { RateLimitStore } from "@kamski-js/stores";
import { isRecord } from "./auth-state.ts";

export interface PasswordPolicy {
  maxLength: number;
  minLength: number;
}

export function assertPasswordPolicy(subject: string, policy: PasswordPolicy): PasswordPolicy {
  if (
    !isRecord(policy) ||
    !Number.isInteger(policy.minLength) ||
    !Number.isInteger(policy.maxLength) ||
    policy.minLength < 1 ||
    policy.maxLength < policy.minLength
  ) {
    throw new Error(
      `${subject} passwordPolicy must declare integer lengths with 1 <= minLength <= maxLength`,
    );
  }
  return policy;
}

export type AuthRateLimitKey<Ctx> =
  | "ip"
  | "session"
  | ((ctx: Readonly<Ctx>) => Promise<string> | string);

export interface AuthRateLimitOptions<Ctx, Key> {
  key?: Key | undefined;
  limit: number;
  onMissingIp?: "reject" | "shared" | undefined;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export function assertRateLimits(subject: string, options: object): void {
  if ("rateLimit" in options) {
    throw new Error(`${subject} declares rateLimit: declare rateLimits as an array`);
  }
  const { rateLimits } = options as { rateLimits?: unknown };
  if (!Array.isArray(rateLimits) || rateLimits.length === 0) {
    throw new Error(`${subject} must declare at least one rate limit in rateLimits`);
  }
}

export function toRateLimitDeclarations<S extends InputSpec, Ctx, Key>(
  rateLimits: readonly AuthRateLimitOptions<Ctx, Key>[] | undefined,
  settings: {
    count: "failures" | "requests";
    defaultIsSession: boolean;
    defaultKey?(input: never, ctx: Readonly<Ctx>): Promise<string> | string;
    keyFunction(
      key: Exclude<Key, "ip" | "session">,
    ): (input: never, ctx: Readonly<Ctx>) => Promise<string> | string;
    resetOnSuccess: boolean;
  },
): readonly RateLimitDeclaration<S, Ctx>[] | undefined {
  if (rateLimits === undefined) {
    return undefined;
  }
  return rateLimits.map((rateLimit) => {
    const base = {
      count: settings.count,
      limit: rateLimit.limit,
      resetOnSuccess: settings.resetOnSuccess,
      store: rateLimit.store,
      windowSeconds: rateLimit.windowSeconds,
    };
    if (rateLimit.key === "ip") {
      return {
        ...base,
        key: "ip" as const,
        onMissingIp: rateLimit.onMissingIp as "reject" | "shared",
      };
    }
    if (rateLimit.key === "session") {
      return { ...base, key: "session" as const };
    }
    if (rateLimit.key === undefined) {
      return settings.defaultIsSession
        ? { ...base, key: "session" as const }
        : {
            ...base,
            key: (input: never, ctx: Readonly<Ctx>) => settings.defaultKey?.(input, ctx) as string,
          };
    }
    return {
      ...base,
      key: settings.keyFunction(rateLimit.key as Exclude<Key, "ip" | "session">),
    };
  }) as readonly RateLimitDeclaration<S, Ctx>[];
}

export function assertNoSingularRateLimit(subject: string, options: object): void {
  if ("rateLimit" in options) {
    throw new Error(`${subject} declares rateLimit: declare rateLimits as an array`);
  }
}

export function defineAuthEndpoint(
  options: object,
  handler: (input: never, ctx: never, resolved: never) => unknown,
): Endpoint {
  return defineEndpoint(options as never, handler as never) as Endpoint;
}
