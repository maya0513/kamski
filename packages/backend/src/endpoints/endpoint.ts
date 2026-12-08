import { parsePath, type Segment } from "../routing/path.ts";
import type { Schema, SchemaDescription } from "../validation/schema.ts";

declare const validatedBrand: unique symbol;

export type Validated<T> = T & { readonly [validatedBrand]: true };

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";

export interface MultipartBody<S extends Schema<unknown>> {
  readonly kamskiMultipart: true;
  readonly schema: S;
}

export function multipart<S extends Schema<unknown>>(schema: S): MultipartBody<S> {
  return { kamskiMultipart: true, schema };
}

export function isMultipartBody(value: unknown): value is MultipartBody<Schema<unknown>> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kamskiMultipart?: unknown }).kamskiMultipart === true
  );
}

const rawOutputBrand: unique symbol = Symbol("kamski.backend.rawOutput");

export interface RawOutput {
  readonly [rawOutputBrand]: true;
  readonly contentType: string;
}

export function raw(contentType: string): RawOutput {
  return { [rawOutputBrand]: true, contentType };
}

export function isRawOutput(value: unknown): value is RawOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [rawOutputBrand]?: unknown })[rawOutputBrand] === true
  );
}

export interface InputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown> | MultipartBody<Schema<unknown>>;
}

type SchemaOutput<X> =
  NonNullable<X> extends Schema<infer T>
    ? T
    : NonNullable<X> extends MultipartBody<Schema<infer T>>
      ? T
      : unknown;

type SchemaInput<X> =
  NonNullable<X> extends { readonly _input?: infer I }
    ? unknown extends I
      ? SchemaOutput<X>
      : I
    : SchemaOutput<X>;

type SchemaOutputAt<S extends InputSpec, K extends "params" | "query" | "body"> = K extends keyof S
  ? SchemaOutput<S[K]>
  : unknown;

export interface InputOf<S extends InputSpec> {
  params: Validated<SchemaOutputAt<S, "params">>;
  query: Validated<SchemaOutputAt<S, "query">>;
  body: Validated<SchemaOutputAt<S, "body">>;
}

export type EndpointCallInput<E> =
  E extends Endpoint<infer S, infer _O>
    ? {
        [K in keyof S as unknown extends SchemaInput<S[K]> ? never : K]: SchemaInput<S[K]>;
      }
    : never;

export type EndpointCallOutput<E> = E extends Endpoint<infer _S, infer O> ? O : never;

export type RequirementResult<T> = { ok: true; value: T } | { ok: false; response: Response };

export interface Requirement<T, Ctx> {
  readonly name: string;
  readonly dependsOn: readonly Requirement<unknown, Ctx>[];
  resolve(
    request: Request,
    ctx: Ctx,
    resolved: readonly unknown[],
  ): Promise<RequirementResult<T>>;
}

type RequirementResolver<T, Ctx> = (
  request: Request,
  ctx: Ctx,
) => Promise<RequirementResult<T>> | RequirementResult<T>;

type DependentRequirementResolver<T, Ctx, D extends readonly Requirement<unknown, Ctx>[]> = (
  request: Request,
  ctx: Ctx,
  resolved: ResolvedValues<D>,
) => Promise<RequirementResult<T>> | RequirementResult<T>;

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
    const resolver = depsOrResolve as RequirementResolver<T, Ctx>;
    return {
      dependsOn: [],
      name,
      resolve: async (request: Request, ctx: Ctx): Promise<RequirementResult<T>> => {
        const result = await resolver(request, ctx);
        return result;
      },
    };
  }
  const dependent = resolve as DependentRequirementResolver<T, Ctx, D>;
  return {
    dependsOn: [...depsOrResolve],
    name,
    resolve: async (
      request: Request,
      ctx: Ctx,
      resolved: readonly unknown[],
    ): Promise<RequirementResult<T>> => {
      const result = await dependent(request, ctx, resolved as ResolvedValues<D>);
      return result;
    },
  };
}

const queuedSetCookies = new WeakMap<Request, string[]>();

export function queueResponseSetCookie(request: Request, setCookie: string): void {
  const queued = queuedSetCookies.get(request);
  if (queued === undefined) {
    queuedSetCookies.set(request, [setCookie]);
  } else {
    queued.push(setCookie);
  }
}

export function takeQueuedSetCookies(request: Request): readonly string[] {
  const queued = queuedSetCookies.get(request) ?? [];
  queuedSetCookies.delete(request);
  return queued;
}

const withResponseBrand: unique symbol = Symbol("kamski.backend.withResponse");

export interface ResponseExtras {
  headers?: Readonly<Record<string, string>>;
  setCookie?: string | readonly string[];
}

export interface WithResponse<O> {
  readonly [withResponseBrand]: true;
  readonly value: O;
  readonly headers: Readonly<Record<string, string>>;
  readonly setCookies: readonly string[];
}

export function withResponse<O>(value: O, extras: ResponseExtras = {}): WithResponse<O> {
  const setCookies: string[] = [];
  if (typeof extras.setCookie === "string") {
    setCookies.push(extras.setCookie);
  } else if (extras.setCookie !== undefined) {
    setCookies.push(...extras.setCookie);
  }
  return {
    [withResponseBrand]: true,
    headers: extras.headers ?? {},
    setCookies,
    value,
  };
}

export function isWithResponse(value: unknown): value is WithResponse<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [withResponseBrand]?: unknown })[withResponseBrand] === true
  );
}

export type ResolvedValues<R extends readonly Requirement<unknown, never>[]> = {
  [K in keyof R]: R[K] extends Requirement<infer T, never> ? T : never;
};

export interface EndpointOptions<
  S extends InputSpec,
  O,
  R extends readonly Requirement<unknown, never>[],
> {
  method: Method;
  path: string;
  input?: S;
  output: Schema<O> | RawOutput;
  auth: "public" | { requires: R };
}

export type RuntimeAccess =
  | { kind: "public" }
  | { kind: "required"; requires: readonly Requirement<unknown, unknown>[] };

export interface RuntimeInputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown> | MultipartBody<Schema<unknown>>;
}

export interface EndpointInput {
  params: unknown;
  query: unknown;
  body: unknown;
}

const endpointBrand: unique symbol = Symbol("kamski.backend.endpoint");

export interface Endpoint<S extends InputSpec = InputSpec, O = unknown> {
  readonly [endpointBrand]: true;
  readonly __types?: { input: S; output: O };
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly Segment[];
  readonly input: RuntimeInputSpec;
  readonly output: Schema<unknown> | RawOutput;
  readonly access: RuntimeAccess;
  handler(input: EndpointInput, ctx: unknown, resolved: readonly unknown[]): Promise<unknown>;
}

function containsCoerce(description: SchemaDescription | undefined): boolean {
  if (description === undefined) {
    return false;
  }
  if (description.kind === "coerce-number") {
    return true;
  }
  if (description.kind === "array") {
    return containsCoerce(description.item);
  }
  if (description.kind === "optional") {
    return containsCoerce(description.inner);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => containsCoerce(field));
  }
  if (description.kind === "union") {
    return description.options.some((option) => containsCoerce(option));
  }
  return false;
}

function assertCoercePlacement(
  where: "body" | "params",
  schema: Schema<unknown> | undefined,
  options: { method: string; path: string },
): void {
  if (schema !== undefined && containsCoerce(schema.description)) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} uses v.coerce in ${where}: v.coerce is only supported in query`,
    );
  }
}

export type ParamsDeclarationProblem =
  | { kind: "undeclared"; names: string[] }
  | { kind: "not-object"; names: string[] }
  | { extra: string[]; kind: "mismatch"; missing: string[] };

export function paramsDeclarationProblem(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
): ParamsDeclarationProblem | null {
  const pathNames: string[] = [];
  for (const segment of segments) {
    if (segment.kind !== "static") {
      pathNames.push(segment.name);
    }
  }
  if (schema === undefined) {
    return pathNames.length === 0 ? null : { kind: "undeclared", names: pathNames };
  }
  const { description } = schema;
  if (description?.kind !== "object") {
    return pathNames.length === 0 ? null : { kind: "not-object", names: pathNames };
  }
  const declaredNames = Object.keys(description.shape),
    missing = pathNames.filter((name) => !declaredNames.includes(name)),
    extra = declaredNames.filter((name) => !pathNames.includes(name));
  return missing.length === 0 && extra.length === 0 ? null : { extra, kind: "mismatch", missing };
}

export function describeParamsProblem(problem: ParamsDeclarationProblem): string {
  if (problem.kind === "undeclared") {
    return `does not declare its path parameters in input.params: ${problem.names.join(", ")}`;
  }
  if (problem.kind === "not-object") {
    return `must declare input.params as an object schema naming its path parameters: ${problem.names.join(", ")}`;
  }
  const details: string[] = [];
  if (problem.missing.length > 0) {
    details.push(`not declared: ${problem.missing.join(", ")}`);
  }
  if (problem.extra.length > 0) {
    details.push(`not in the path: ${problem.extra.join(", ")}`);
  }
  return `declares input.params that do not match its path parameters (${details.join("; ")})`;
}

export type RequirementDependencyProblem =
  | { dependency: string; kind: "missing"; requirement: string }
  | { dependency: string; kind: "order"; requirement: string }
  | { kind: "duplicate"; name: string };

export function requirementDependenciesProblem(
  requires: readonly Requirement<unknown, unknown>[],
): RequirementDependencyProblem | null {
  const firstIndex = new Map<Requirement<unknown, unknown>, number>();
  for (const [index, req] of requires.entries()) {
    if (!firstIndex.has(req)) {
      firstIndex.set(req, index);
    }
  }
  const seen = new Set<Requirement<unknown, unknown>>(),
    seenNames = new Set<string>();
  for (const [index, req] of requires.entries()) {
    if (seen.has(req) || seenNames.has(req.name)) {
      return { kind: "duplicate", name: req.name };
    }
    seen.add(req);
    seenNames.add(req.name);
    for (const dep of req.dependsOn) {
      const depIndex = firstIndex.get(dep);
      if (depIndex === undefined) {
        return { dependency: dep.name, kind: "missing", requirement: req.name };
      }
      if (depIndex >= index) {
        return { dependency: dep.name, kind: "order", requirement: req.name };
      }
    }
  }
  return null;
}

export function describeRequirementProblem(problem: RequirementDependencyProblem): string {
  if (problem.kind === "duplicate") {
    return `lists the requirement "${problem.name}" more than once in auth.requires: a requirement may appear only once`;
  }
  if (problem.kind === "missing") {
    return `the requirement "${problem.requirement}" depends on "${problem.dependency}", which is not listed in auth.requires`;
  }
  return `the requirement "${problem.requirement}" depends on "${problem.dependency}", which does not appear before it in auth.requires: a dependency must be listed before the requirement that uses it`;
}

function assertParamsDeclaration(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
  options: { method: string; path: string },
): void {
  const problem = paramsDeclarationProblem(segments, schema);
  if (problem !== null) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} ${describeParamsProblem(problem)}`,
    );
  }
}

export function isEndpoint(value: unknown): value is Endpoint {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<PropertyKey, unknown>)[endpointBrand] === true
  );
}

const METHODS: ReadonlySet<string> = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
]);

function assertDeclaration(options: unknown): void {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("endpoint options must be an object");
  }
  const declared = options as Record<string, unknown>;
  if (typeof declared.method !== "string" || !METHODS.has(declared.method)) {
    throw new TypeError(`endpoint method is invalid: ${String(declared.method)}`);
  }
  if (typeof declared.path !== "string") {
    throw new TypeError("endpoint path must be a string");
  }
  const output = declared.output as { run?: unknown } | undefined;
  if (output === undefined || (typeof output.run !== "function" && !isRawOutput(output))) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare an output schema or a raw output`,
    );
  }
  const authValue: unknown = declared.auth;
  const authIsValid =
    authValue === "public" ||
    (typeof authValue === "object" &&
      authValue !== null &&
      Array.isArray((authValue as { requires?: unknown }).requires));
  if (!authIsValid) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare auth: "public" or { requires: [...] } (default is deny)`,
    );
  }
  const requiresValue = (authValue as { requires?: unknown } | null)?.requires;
  if (Array.isArray(requiresValue) && requiresValue.length === 0) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} declares auth with an empty requires list: declare at least one requirement, or use "public"`,
    );
  }
}

export function endpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
>(
  options: EndpointOptions<S, O, R>,
  handler: (
    input: InputOf<S>,
    ctx: Ctx,
    resolved: ResolvedValues<R>,
  ) => Promise<O | Response | WithResponse<O>> | O | Response | WithResponse<O>,
): Endpoint<S, O> {
  assertDeclaration(options);
  assertCoercePlacement("params", options.input?.params, options);
  const bodyOption = options.input?.body,
    bodySchema = isMultipartBody(bodyOption) ? bodyOption.schema : bodyOption;
  assertCoercePlacement("body", bodySchema, options);
  const segments = parsePath(options.path);
  assertParamsDeclaration(segments, options.input?.params, options);
  const access: RuntimeAccess =
    options.auth === "public"
      ? { kind: "public" }
      : { kind: "required", requires: options.auth.requires };
  if (access.kind === "required") {
    const problem = requirementDependenciesProblem(access.requires);
    if (problem !== null) {
      throw new TypeError(
        `endpoint ${options.method} ${options.path} ${describeRequirementProblem(problem)}`,
      );
    }
  }
  return {
    [endpointBrand]: true,
    access,
    handler: async (
      input: EndpointInput,
      ctx: unknown,
      resolved: readonly unknown[],
    ): Promise<unknown> => {
      const value = await handler(input as InputOf<S>, ctx as Ctx, resolved as ResolvedValues<R>);
      return value;
    },
    input: options.input ?? {},
    method: options.method,
    output: options.output,
    path: options.path,
    segments,
  };
}

export function json(status: number, value: unknown): Response {
  return Response.json(value ?? null, { status });
}
