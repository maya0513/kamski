import type {
  Requirement,
  RequirementOpenApi,
  RequirementResult,
  RequirementValues,
} from "./endpoint-options.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RequirementOptions<Deps extends readonly Requirement<any, any>[] = []> {
  deps?: Deps | undefined;
  openapi?: RequirementOpenApi | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Resolver<Value, Ctx, Deps extends readonly Requirement<any, any>[]> = (
  request: Request,
  ctx: Readonly<Ctx>,
  deps: RequirementValues<Deps>,
) => Promise<RequirementResult<Value>> | RequirementResult<Value>;

export function defineRequirement<
  Value,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Deps extends readonly Requirement<any, any>[] = [],
>(
  name: string,
  resolver: Resolver<Value, Ctx, Deps>,
  options?: RequirementOptions<Deps>,
): Requirement<Value, Ctx>;
export function defineRequirement<
  Value,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Deps extends readonly Requirement<any, any>[],
>(name: string, deps: Deps, resolver: Resolver<Value, Ctx, Deps>): Requirement<Value, Ctx>;
export function defineRequirement<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Deps extends readonly Requirement<any, any>[],
  Value,
  Ctx = unknown,
>(name: string, deps: Deps, resolver: Resolver<Value, Ctx, Deps>): Requirement<Value, Ctx>;
export function defineRequirement(
  name: unknown,
  resolverOrDeps: unknown,
  optionsOrResolver?: unknown,
): Requirement {
  if (typeof name !== "string" || name === "") {
    throw new TypeError("requirement name must be a non-empty string");
  }
  let deps: readonly Requirement<unknown, never>[] = [];
  let openapi: RequirementOpenApi | undefined;
  let resolver: unknown;
  let depsDeclared = false;
  if (Array.isArray(resolverOrDeps)) {
    depsDeclared = true;
    deps = resolverOrDeps as readonly Requirement<unknown, never>[];
    resolver = optionsOrResolver;
    if (typeof resolver !== "function") {
      throw new TypeError(
        `requirement "${name}" declares dependencies but no resolver: pass the resolver as the third argument`,
      );
    }
  } else {
    resolver = resolverOrDeps;
    if (typeof resolver !== "function") {
      throw new TypeError(`requirement "${name}" must declare a resolver function`);
    }
    const options = optionsOrResolver as RequirementOptions | undefined;
    if (options !== undefined) {
      if (typeof options !== "object" || options === null) {
        throw new TypeError(`requirement "${name}" options must be an object`);
      }
      for (const key of Object.keys(options)) {
        if (key !== "deps" && key !== "openapi") {
          throw new Error(
            `requirement "${name}" has an unknown field "${key}": known fields are deps, openapi`,
          );
        }
      }
      deps = options.deps ?? [];
      openapi = options.openapi;
    }
  }
  if (!Array.isArray(deps)) {
    throw new TypeError(`requirement "${name}" deps must be an array of requirements`);
  }
  const resolve = resolver as (
    request: Request,
    ctx: unknown,
    deps: readonly unknown[],
  ) => Promise<RequirementResult<unknown>> | RequirementResult<unknown>;
  return Object.freeze({
    dependsOn: Object.freeze([...deps]),
    name,
    ...(openapi === undefined ? {} : { openapi }),
    resolve: (request: Request, ctx: unknown, values: readonly unknown[]) =>
      resolve(request, ctx, (depsDeclared || deps.length > 0 ? values : undefined) as never),
  });
}
