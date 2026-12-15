import type { RawOutput } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";

export type RequirementResult<T> = { ok: true; value: T } | { ok: false; response: Response };

export interface ResponseHeaderDeclaration {
  description?: string;
  required?: boolean;
}

export type ResponseHeadersDeclaration = Readonly<
  Record<string, string | ResponseHeaderDeclaration>
>;

export interface DeclaredResponse {
  schema: Schema<unknown> | RawOutput;
  description: string;
  headers?: ResponseHeadersDeclaration;
}

export type DeclaredResponses = Readonly<
  Record<number, Schema<unknown> | RawOutput | DeclaredResponse>
>;

export interface RequirementSecurityScheme {
  name: string;
  scheme: Readonly<Record<string, unknown>>;
}

export interface RequirementHeaderParameter {
  name: string;
  required?: boolean;
}

export interface RequirementOpenApi {
  description?: string;
  securityScheme?: RequirementSecurityScheme;
  headerParameter?: RequirementHeaderParameter;
  responses?: DeclaredResponses;
}

export interface RequirementOptions<
  D extends readonly Requirement<unknown, never>[] = readonly [],
> {
  deps?: D;
  openapi?: RequirementOpenApi;
}

export interface Requirement<T, Ctx> {
  readonly kamskiKind?: "csrf" | "session";
  readonly kamskiCookieName?: string;
  readonly kamskiCsrfCookieName?: string;
  readonly kamskiHeaderName?: string;
  readonly name: string;
  readonly dependsOn: readonly Requirement<unknown, Ctx>[];
  readonly openapi?: RequirementOpenApi;
  resolve(
    request: Request,
    ctx: Ctx,
    resolved: readonly unknown[],
  ): Promise<RequirementResult<T>> | RequirementResult<T>;
}

export type ResolvedValues<R extends readonly Requirement<unknown, never>[]> = {
  [K in keyof R]: R[K] extends Requirement<infer T, never> ? T : never;
};

type RequirementResolver<T, Ctx> = (
  request: Request,
  ctx: Readonly<Ctx>,
) => Promise<RequirementResult<T>> | RequirementResult<T>;

type DependentRequirementResolver<T, Ctx, D extends readonly Requirement<unknown, Ctx>[]> = (
  request: Request,
  ctx: Readonly<Ctx>,
  resolved: ResolvedValues<D>,
) => Promise<RequirementResult<T>> | RequirementResult<T>;

function dependentRequirement<T, Ctx, D extends readonly Requirement<unknown, Ctx>[]>(args: {
  name: string;
  dependsOn: D;
  resolve: DependentRequirementResolver<T, Ctx, D>;
  openapi: RequirementOpenApi | undefined;
}): Requirement<T, Ctx> {
  const { name, dependsOn, resolve, openapi } = args;
  return Object.freeze({
    dependsOn: Object.freeze([...dependsOn]),
    name,
    ...(openapi === undefined ? {} : { openapi }),
    resolve: (
      request: Request,
      ctx: Ctx,
      resolved: readonly unknown[],
    ): Promise<RequirementResult<T>> | RequirementResult<T> =>
      resolve(request, ctx, resolved as ResolvedValues<D>),
  });
}

export function defineRequirement<T, Ctx>(
  name: string,
  resolve: RequirementResolver<T, Ctx>,
  options?: RequirementOptions,
): Requirement<T, Ctx>;
export function defineRequirement<T, Ctx, const D extends readonly Requirement<unknown, Ctx>[]>(
  name: string,
  resolve: DependentRequirementResolver<T, Ctx, D>,
  options: RequirementOptions<D> & { deps: D },
): Requirement<T, Ctx>;
export function defineRequirement<T, Ctx, const D extends readonly Requirement<unknown, Ctx>[]>(
  name: string,
  dependsOn: D,
  resolve: DependentRequirementResolver<T, Ctx, D>,
): Requirement<T, Ctx>;
export function defineRequirement<
  T,
  Ctx,
  const D extends readonly Requirement<unknown, Ctx>[] = readonly [],
>(
  name: string,
  depsOrResolve: D | DependentRequirementResolver<T, Ctx, D>,
  resolveOrOptions?: DependentRequirementResolver<T, Ctx, D> | RequirementOptions<D>,
): Requirement<T, Ctx> {
  if (typeof depsOrResolve === "function") {
    const options = resolveOrOptions as RequirementOptions<D> | undefined,
      deps = options?.deps;
    if (deps !== undefined && deps.length > 0) {
      return dependentRequirement({
        dependsOn: deps,
        name,
        openapi: options?.openapi,
        resolve: depsOrResolve,
      });
    }
    const resolver = depsOrResolve as RequirementResolver<T, Ctx>;
    return Object.freeze({
      dependsOn: Object.freeze([]),
      name,
      ...(options?.openapi === undefined ? {} : { openapi: options.openapi }),
      resolve: (request: Request, ctx: Ctx): Promise<RequirementResult<T>> | RequirementResult<T> =>
        resolver(request, ctx),
    });
  }
  if (typeof resolveOrOptions !== "function") {
    throw new TypeError(
      `requirement "${name}" declares dependencies but no resolver: pass the resolver as the third argument`,
    );
  }
  return dependentRequirement({
    dependsOn: depsOrResolve,
    name,
    openapi: undefined,
    resolve: resolveOrOptions,
  });
}
