import type {
  InputSpec,
  RateLimitDeclaration,
  RateLimitKey,
  RateLimitMissingIp,
} from "@kamski-js/backend";
import type { RateLimitStore } from "@kamski-js/stores";

export function assertRateLimitsOption(options: object, subject: string): void {
  if ("rateLimit" in options) {
    throw new Error(
      `${subject} declares rateLimit: declare rateLimits as an array of rate limit declarations, one per independent limit`,
    );
  }
}

interface AuthRateLimitBase<Ctx> {
  limit: number;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

type CustomAuthRateLimit<
  Ctx,
  Key extends (...args: never[]) => Promise<string> | string,
> = AuthRateLimitBase<Ctx> & { key?: Key | undefined; onMissingIp?: never };

export type AuthRateLimit<Ctx, Key extends (...args: never[]) => Promise<string> | string> =
  | (AuthRateLimitBase<Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp })
  | (AuthRateLimitBase<Ctx> & { key: "session"; onMissingIp?: never })
  | CustomAuthRateLimit<Ctx, Key>;

function isIpRateLimit<Ctx, Key extends (...args: never[]) => Promise<string> | string>(
  rateLimit: AuthRateLimit<Ctx, Key>,
): rateLimit is AuthRateLimitBase<Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp } {
  return rateLimit.key === "ip";
}

function isSessionRateLimit<Ctx, Key extends (...args: never[]) => Promise<string> | string>(
  rateLimit: AuthRateLimit<Ctx, Key>,
): rateLimit is AuthRateLimitBase<Ctx> & { key: "session"; onMissingIp?: never } {
  return rateLimit.key === "session";
}

export function authRateLimitDeclarations<
  Spec extends InputSpec,
  Ctx,
  Key extends (...args: never[]) => Promise<string> | string,
>(args: {
  count: "failures" | "requests";
  keyFor(rateLimit: CustomAuthRateLimit<Ctx, Key>): Exclude<RateLimitKey<Spec, Ctx>, "ip">;
  rateLimits: readonly AuthRateLimit<Ctx, Key>[];
  resetOnSuccess?: boolean;
}): RateLimitDeclaration<Spec, Ctx>[] {
  return args.rateLimits.map((rateLimit): RateLimitDeclaration<Spec, Ctx> => {
    const base = {
      count: args.count,
      limit: rateLimit.limit,
      ...(args.resetOnSuccess === true ? { resetOnSuccess: true } : {}),
      store: rateLimit.store,
      windowSeconds: rateLimit.windowSeconds,
    };
    if (isIpRateLimit(rateLimit)) {
      return { ...base, key: "ip", onMissingIp: rateLimit.onMissingIp };
    }
    if (isSessionRateLimit(rateLimit)) {
      return { ...base, key: "session" };
    }
    return { ...base, key: args.keyFor(rateLimit) };
  });
}
