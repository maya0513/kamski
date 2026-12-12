export type RequirementResult<T> = { ok: true; value: T } | { ok: false; response: Response };

export interface Requirement<T, Ctx> {
  readonly kamskiKind?: "csrf" | "session";
  readonly kamskiCookieName?: string;
  readonly kamskiHeaderName?: string;
  readonly name: string;
  readonly dependsOn: readonly Requirement<unknown, Ctx>[];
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

function dependentRequirement<T, Ctx, D extends readonly Requirement<unknown, Ctx>[]>(
  name: string,
  dependsOn: D,
  resolve: DependentRequirementResolver<T, Ctx, D>,
): Requirement<T, Ctx> {
  return Object.freeze({
    dependsOn: Object.freeze([...dependsOn]),
    name,
    resolve: (
      request: Request,
      ctx: Ctx,
      resolved: readonly unknown[],
    ): Promise<RequirementResult<T>> | RequirementResult<T> =>
      resolve(request, ctx, resolved as ResolvedValues<D>),
  });
}

export function requirement<T, Ctx>(
  name: string,
  resolve: RequirementResolver<T, Ctx>,
): Requirement<T, Ctx>;
export function requirement<T, Ctx, const D extends readonly Requirement<unknown, Ctx>[]>(
  name: string,
  dependsOn: D,
  resolve: DependentRequirementResolver<T, Ctx, D>,
): Requirement<T, Ctx>;
export function requirement<
  T,
  Ctx,
  const D extends readonly Requirement<unknown, Ctx>[] = readonly [],
>(
  name: string,
  depsOrResolve: D | RequirementResolver<T, Ctx>,
  resolve?: DependentRequirementResolver<T, Ctx, D>,
): Requirement<T, Ctx> {
  if (typeof depsOrResolve === "function") {
    const resolver = depsOrResolve;
    return Object.freeze({
      dependsOn: Object.freeze([]),
      name,
      resolve: (request: Request, ctx: Ctx): Promise<RequirementResult<T>> | RequirementResult<T> =>
        resolver(request, ctx),
    });
  }
  if (resolve === undefined) {
    throw new TypeError(
      `requirement "${name}" declares dependencies but no resolver: pass the resolver as the third argument`,
    );
  }
  return dependentRequirement(name, depsOrResolve, resolve);
}
