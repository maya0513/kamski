import { isCsvOutput, isWithResponse, type CacheInvalidationTarget } from "@kamski-js/core";
import { resolveCacheTagTargets } from "@kamski-js/core/internal";
import type { Endpoint } from "./endpoint.ts";
import type { InputSpec, Method, ResolvedInput } from "./endpoint-options.ts";
import { isStateChangingMethod } from "./transport-declaration.ts";

export type StateChangingMethod = "DELETE" | "PATCH" | "POST" | "PUT";

export interface CacheInvalidationArgs<Spec extends InputSpec = InputSpec, Result = unknown> {
  input: ResolvedInput<Spec>;
  result: Result;
}

export type CacheInvalidationDeclaration<Spec extends InputSpec = InputSpec, Result = unknown> =
  | readonly CacheInvalidationTarget[]
  | ((
      args: CacheInvalidationArgs<Spec, Result>,
    ) => Promise<readonly CacheInvalidationTarget[]> | readonly CacheInvalidationTarget[]);

export type EmptyInvalidatesDeclaration<MethodType extends Method> =
  MethodType extends StateChangingMethod
    ? { invalidates: readonly [] }
    : { invalidates?: readonly [] | undefined };

export type InvalidatesDeclaration<
  MethodType extends Method,
  Spec extends InputSpec = InputSpec,
  Result = unknown,
> = MethodType extends StateChangingMethod
  ? { invalidates: CacheInvalidationDeclaration<Spec, Result> }
  : { invalidates?: readonly [] | undefined };

export function assertCacheInvalidationDeclaration(args: {
  context: string;
  declared: unknown;
  method: string;
  output: unknown;
}): CacheInvalidationDeclaration {
  const { context, declared, method, output } = args;
  if (!isStateChangingMethod(method)) {
    if (declared === undefined || (Array.isArray(declared) && declared.length === 0)) {
      return Object.freeze([]);
    }
    throw new Error(
      `${context} declares invalidates on a safe method: cache invalidation belongs to a method that changes state`,
    );
  }
  if (declared === undefined) {
    throw new Error(
      `${context} must declare invalidates: declare invalidates: [] when the endpoint invalidates no page cache, or list the cache tags it invalidates`,
    );
  }
  if (typeof declared !== "function" && !Array.isArray(declared)) {
    throw new TypeError(
      `${context} declares invalidates outside an array or a function: declare invalidates: [] or a function of { input, result } returning cache tags`,
    );
  }
  if (isCsvOutput(output) && (typeof declared === "function" || declared.length > 0)) {
    throw new Error(
      `${context} declares invalidates beside a csv output: a csv response is not complete when it is returned, so declare invalidates: []`,
    );
  }
  if (typeof declared === "function") {
    return declared as CacheInvalidationDeclaration;
  }
  resolveCacheTagTargets(`${context} invalidates`, declared);
  return Object.freeze([...declared]) as CacheInvalidationDeclaration;
}

export function cacheInvalidationDeclared(endpoint: Endpoint): boolean {
  const { invalidates } = endpoint;
  return (
    typeof invalidates === "function" || (Array.isArray(invalidates) && invalidates.length > 0)
  );
}

export function assertCacheInvalidationBound(endpoints: readonly Endpoint[]): void {
  for (const endpoint of endpoints) {
    if (cacheInvalidationDeclared(endpoint)) {
      throw new Error(
        `endpoint ${endpoint.method} ${endpoint.path} declares cache invalidation but no page cache is bound: pass invalidateCache to createDispatcher, or declare invalidates: [] in a backend-only app`,
      );
    }
  }
}

function isSuccessResponse(endpoint: Endpoint, response: Response): boolean {
  if (response.status === endpoint.status) {
    return true;
  }
  return (
    [301, 302, 303, 307, 308].includes(response.status) &&
    response.headers.has("location") &&
    response.headers.get("x-kamski-declared-error") !== "1"
  );
}

export async function invalidateAfterSuccess(args: {
  endpoint: Endpoint;
  input: unknown;
  invalidateCache: ((tags: readonly string[]) => Promise<void>) | undefined;
  response: Response;
  result: unknown;
}): Promise<void> {
  const { endpoint, input, invalidateCache, response, result } = args;
  if (!isSuccessResponse(endpoint, response)) {
    return;
  }
  const context = `endpoint ${endpoint.method} ${endpoint.path}`;
  const invalidates: unknown = Reflect.get(endpoint, "invalidates");
  if (invalidates === undefined) {
    if (isStateChangingMethod(endpoint.method)) {
      throw new Error(
        `${context} must declare invalidates: declare invalidates: [] when the endpoint invalidates no page cache, or list the cache tags it invalidates`,
      );
    }
    return;
  }
  const value = isWithResponse(result) ? result.value : result;
  const targets: unknown =
    typeof invalidates === "function"
      ? await (invalidates as (args: { input: unknown; result: unknown }) => unknown)({
          input,
          result: value,
        })
      : invalidates;
  if (!Array.isArray(targets)) {
    throw new TypeError(
      `${context} invalidates must return an array of cache tags declared with defineCacheTag()`,
    );
  }
  const tags = resolveCacheTagTargets(`${context} invalidates`, targets);
  if (tags.length === 0) {
    return;
  }
  if (invalidateCache === undefined) {
    throw new Error(
      `${context} declares cache invalidation but no page cache is bound: pass invalidateCache to the dispatcher, or declare invalidates: [] in a backend-only app`,
    );
  }
  await invalidateCache(tags);
}
