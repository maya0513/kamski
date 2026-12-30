import type { D1DatabaseLike } from "./d1.ts";

export type {
  D1AllResult,
  D1BatchResult,
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1Value,
} from "./d1.ts";

export interface KvListResultLike {
  cursor?: string | undefined;
  keys: { expiration?: number; metadata?: unknown; name: string }[];
  list_complete: boolean;
}

export interface KvNamespaceLike {
  delete(key: string): Promise<void>;
  get(key: string): Promise<string | null>;
  get(key: string, type: "text" | "json" | "arrayBuffer" | "stream"): Promise<unknown>;
  list?(options?: {
    cursor?: string | undefined;
    limit?: number;
    prefix?: string;
  }): Promise<KvListResultLike>;
  put(
    key: string,
    value: string,
    options?: { expiration?: number; expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
}

export interface R2ObjectLike {
  customMetadata?: Record<string, string> | undefined;
  etag: string;
  httpEtag?: string | undefined;
  httpMetadata?: Record<string, string> | undefined;
  key: string;
  size: number;
  uploaded?: Date | undefined;
  version?: string | undefined;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  body: ReadableStream;
  json?<T = unknown>(): Promise<T>;
  text?(): Promise<string>;
}

export interface R2ListResultLike {
  cursor?: string;
  delimitedPrefixes?: string[];
  objects: R2ObjectLike[];
  truncated: boolean;
}

export interface R2BucketLike {
  delete(key: string): Promise<void>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<R2ObjectLike | null>;
  list(options?: {
    cursor?: string;
    delimiter?: string;
    limit?: number;
    prefix?: string;
  }): Promise<R2ListResultLike>;
  put(
    key: string,
    value: Uint8Array,
    options?: {
      customMetadata?: Record<string, string>;
      httpMetadata?: Record<string, string>;
    },
  ): Promise<R2ObjectLike | null>;
}

export interface QueueBindingLike {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
  sendBatch?(messages: Iterable<{ body: unknown; delaySeconds?: number }>): Promise<void>;
}

function bindingValue(env: unknown, name: string): object | undefined {
  if (typeof env !== "object" || env === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(env, name);
  return typeof value === "object" && value !== null ? value : undefined;
}

function hasMethods(value: object | undefined, methods: readonly string[]): boolean {
  return (
    value !== undefined &&
    methods.every((method) => typeof Reflect.get(value, method) === "function")
  );
}

function isD1Database(value: object | undefined): value is D1DatabaseLike {
  return hasMethods(value, ["prepare", "batch"]);
}

function isKvNamespace(value: object | undefined): value is KvNamespaceLike {
  return hasMethods(value, ["get", "put", "delete"]);
}

function isR2Bucket(value: object | undefined): value is R2BucketLike {
  return hasMethods(value, ["get", "head", "put", "delete", "list"]);
}

function isQueueBinding(value: object | undefined): value is QueueBindingLike {
  return hasMethods(value, ["send"]);
}

function requireMethods<T extends object>(
  args: { env: unknown; kind: string; name: string },
  guard: (value: object | undefined) => value is T,
): T {
  const value = bindingValue(args.env, args.name);
  if (!guard(value)) {
    throw new Error(
      `the ${args.name} ${args.kind} binding is missing from the worker env: declare it in defineServer bindings`,
    );
  }
  return value;
}

export function d1Binding(env: unknown, name: string): D1DatabaseLike {
  return requireMethods({ env, kind: "d1", name }, isD1Database);
}

export function kvBinding(env: unknown, name: string): KvNamespaceLike {
  return requireMethods({ env, kind: "kv", name }, isKvNamespace);
}

export function r2Binding(env: unknown, name: string): R2BucketLike {
  return requireMethods({ env, kind: "r2", name }, isR2Bucket);
}

export function queueBinding(env: unknown, name: string): QueueBindingLike {
  const value = bindingValue(env, name);
  if (!isQueueBinding(value)) {
    throw new Error(
      `the ${name} queue binding is missing from the worker env: declare it in defineServer bindings or the queue transport in defineJobs`,
    );
  }
  return value;
}

export type BindingKind = "d1" | "kv" | "queue" | "r2";

const BINDING_BRAND = Symbol.for("kamski.bindingSpec");

export interface BindingSpec<Kind extends BindingKind, Value = unknown> {
  readonly kind: Kind;
  readonly [BINDING_BRAND]: true;
  readonly valueType?: Value;
}

export type BindingShape = Record<string, BindingSpec<BindingKind>>;

export interface BindingsDeclaration<Shape extends BindingShape = BindingShape> {
  readonly shape: Shape;
}

export interface BindingValues {
  d1: D1DatabaseLike;
  kv: KvNamespaceLike;
  queue: QueueBindingLike;
  r2: R2BucketLike;
}

export type BindingValue<Kind extends BindingKind> = BindingValues[Kind];

export type ResolvedBindings<Shape extends BindingShape> = {
  readonly [Key in keyof Shape]: Shape[Key] extends { readonly valueType?: infer Value }
    ? Value
    : never;
};

export interface BindingSummaryEntry {
  kind: BindingKind;
  name: string;
}

function bindingSpec<Kind extends BindingKind>(kind: Kind): BindingSpec<Kind, BindingValues[Kind]> {
  return Object.freeze({ kind, [BINDING_BRAND]: true as const });
}

export const binding = {
  d1: (): BindingSpec<"d1", D1DatabaseLike> => bindingSpec("d1"),
  kv: (): BindingSpec<"kv", KvNamespaceLike> => bindingSpec("kv"),
  queue: (): BindingSpec<"queue", QueueBindingLike> => bindingSpec("queue"),
  r2: (): BindingSpec<"r2", R2BucketLike> => bindingSpec("r2"),
};

const BINDING_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const BINDING_KINDS: ReadonlySet<string> = new Set(["d1", "kv", "queue", "r2"]);

export function defineBindings<Shape extends BindingShape>(
  shape: Shape,
): BindingsDeclaration<Shape> {
  const entries = Object.entries(shape);
  if (entries.length === 0) {
    throw new Error("defineBindings must declare at least one binding");
  }
  for (const [name, spec] of entries) {
    if (!BINDING_NAME.test(name)) {
      throw new Error(`binding name must be an environment variable name such as "DB": ${name}`);
    }
    if (name === "ASSETS") {
      throw new Error("binding name ASSETS is reserved for static asset delivery");
    }
    const candidate: unknown = spec;
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      Reflect.get(candidate, BINDING_BRAND) !== true ||
      !BINDING_KINDS.has(String(Reflect.get(candidate, "kind")))
    ) {
      throw new TypeError(`binding ${name} must be declared with binding.*`);
    }
  }
  return Object.freeze({ shape: Object.freeze({ ...shape }) });
}

export function bindingSummary<Shape extends BindingShape>(
  declaration: BindingsDeclaration<Shape> | undefined,
): BindingSummaryEntry[] {
  if (declaration === undefined) {
    return [];
  }
  return Object.entries(declaration.shape).map(([name, spec]) => ({ kind: spec.kind, name }));
}

const BINDING_GUARDS: Record<BindingKind, (value: object | undefined) => boolean> = {
  d1: isD1Database,
  kv: isKvNamespace,
  queue: isQueueBinding,
  r2: isR2Bucket,
};

export function resolveBindings<Shape extends BindingShape>(
  declaration: BindingsDeclaration<Shape>,
  source: unknown,
  options?: { required?: boolean },
): ResolvedBindings<Shape> {
  const resolved: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [name, spec] of Object.entries(declaration.shape)) {
    const value = bindingValue(source, name);
    if (value === undefined) {
      if (options?.required === false) {
        Object.defineProperty(resolved, name, {
          configurable: true,
          enumerable: true,
          value: undefined,
          writable: true,
        });
      } else {
        errors.push(`${name} (${spec.kind}) binding is missing`);
      }
    } else if (BINDING_GUARDS[spec.kind](value)) {
      Object.defineProperty(resolved, name, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    } else {
      errors.push(`${name} (${spec.kind}) binding does not provide the declared interface`);
    }
  }
  if (errors.length > 0) {
    throw new Error(
      `bindings declaration is not satisfied:\n${errors.map((error) => `- ${error}`).join("\n")}`,
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return Object.freeze(resolved) as ResolvedBindings<Shape>;
}
