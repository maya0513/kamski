import { assertKnownKeys } from "./assert.ts";
import type { AfterRegistration } from "./request-scope.ts";
import type { DeadLetter } from "./job-transitions.ts";
import type { ResolvedJobSchedule } from "./job-schedule.ts";

export interface JobDelayPolicy {
  maxDelayMs: number;
  rounding: "ceil-to-seconds" | "exact";
}

export const MEMORY_JOB_DELAY_POLICY: JobDelayPolicy = Object.freeze({
  maxDelayMs: 2_147_483_647,
  rounding: "exact",
});

export const CLOUDFLARE_JOB_DELAY_POLICY: JobDelayPolicy = Object.freeze({
  maxDelayMs: 43_200_000,
  rounding: "ceil-to-seconds",
});

export interface EnqueueOptions {
  delayMs?: number;
  id?: string;
  idempotencyKey?: string;
}

export type EnqueueResult =
  | { effectiveDelayMs: number; id: string; kind: "enqueued" }
  | { id: string; idempotencyKey: string; kind: "duplicate" };

export interface OccurrenceEnqueueRequest {
  idempotencyKey: string | null;
  job: string;
  occurrenceId: string;
  payload: unknown;
  registerAfter?: AfterRegistration | undefined;
  schedule: ResolvedJobSchedule;
  traceparent?: string | undefined;
  scheduledAt: Date;
}

export interface EnqueueTrace {
  registerAfter?: AfterRegistration | undefined;
  traceparent?: string | undefined;
}

const ENQUEUE_TRACE = Symbol.for("kamski.enqueueTrace");

export function withEnqueueTrace(
  options: EnqueueOptions | undefined,
  trace: EnqueueTrace,
): EnqueueOptions {
  if (trace.registerAfter === undefined && trace.traceparent === undefined) {
    return options ?? {};
  }
  return { ...options, [ENQUEUE_TRACE]: trace } as EnqueueOptions;
}

export function enqueueTraceOf(options: EnqueueOptions | undefined): EnqueueTrace {
  if (options === undefined) {
    return {};
  }
  const trace: unknown = Reflect.get(options, ENQUEUE_TRACE);
  return typeof trace === "object" && trace !== null ? trace : {};
}

export interface OccurrenceEnqueueResult {
  kind: "duplicate" | "enqueued" | "skipped-overlap";
}

export interface JobQueue<Payloads extends Record<string, unknown> = Record<string, unknown>> {
  readonly delayPolicy: JobDelayPolicy;
  enqueue<Name extends keyof Payloads & string>(
    name: Name,
    payload: Payloads[Name],
    options?: EnqueueOptions,
  ): Promise<EnqueueResult>;
}

export interface JobProducer<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> extends JobQueue<Payloads> {
  readonly deadLetters: (() => DeadLetter[]) | null;
  readonly drain: (() => Promise<void>) | null;
  readonly enqueueOccurrence:
    | ((request: OccurrenceEnqueueRequest) => Promise<OccurrenceEnqueueResult>)
    | null;
  readonly pendingCount: (() => number) | null;
}

export type JobQueueCtx<Base, Payloads extends Record<string, unknown>> = Base & {
  jobQueue: JobQueue<Payloads>;
};

export interface JobProducerOverrides<Payloads extends Record<string, unknown>> {
  delayPolicy?: JobDelayPolicy;
  enqueue?: JobQueue<Payloads>["enqueue"];
}

const PRODUCER_FIELDS = [
  "deadLetters",
  "delayPolicy",
  "drain",
  "enqueue",
  "enqueueOccurrence",
  "pendingCount",
] as const;

export function assertDelayPolicy(value: unknown, where: string): JobDelayPolicy {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${where} delayPolicy must declare maxDelayMs and rounding`);
  }
  const policy = value as Partial<JobDelayPolicy>;
  assertKnownKeys({
    allowed: ["maxDelayMs", "rounding"],
    value,
    where: `${where} delayPolicy`,
  });
  if (!Number.isInteger(policy.maxDelayMs) || (policy.maxDelayMs as number) < 0) {
    throw new Error(`${where} delayPolicy maxDelayMs must be a non-negative integer`);
  }
  if (policy.rounding !== "exact" && policy.rounding !== "ceil-to-seconds") {
    throw new Error(`${where} delayPolicy rounding must be "exact" or "ceil-to-seconds"`);
  }
  return Object.freeze({
    maxDelayMs: policy.maxDelayMs as number,
    rounding: policy.rounding,
  });
}

export function assertJobProducer<Payloads extends Record<string, unknown>>(
  value: unknown,
  where: string,
): JobProducer<Payloads> {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`${where} must be a job producer object`);
  }
  for (const field of PRODUCER_FIELDS) {
    if (!Object.hasOwn(value, field)) {
      throw new TypeError(
        `${where} is missing the "${field}" field: declare every producer hook explicitly, or wrap an existing producer with wrapJobProducer`,
      );
    }
  }
  assertKnownKeys({
    allowed: [...PRODUCER_FIELDS],
    value,
    where,
  });
  const producer = value as JobProducer<Payloads>;
  if (typeof producer.enqueue !== "function") {
    throw new TypeError(`${where} enqueue must be a function`);
  }
  for (const field of ["deadLetters", "drain", "enqueueOccurrence", "pendingCount"] as const) {
    if (producer[field] !== null && typeof producer[field] !== "function") {
      throw new TypeError(`${where} ${field} must be a function or null`);
    }
  }
  assertDelayPolicy(producer.delayPolicy, where);
  return producer;
}

export function wrapJobProducer<Payloads extends Record<string, unknown>>(
  producer: JobProducer<Payloads>,
  overrides: JobProducerOverrides<Payloads> = {},
): JobProducer<Payloads> {
  assertJobProducer(producer, "wrapJobProducer producer");
  const overridesCandidate: unknown = overrides;
  if (
    typeof overridesCandidate !== "object" ||
    overridesCandidate === null ||
    Array.isArray(overridesCandidate)
  ) {
    throw new TypeError(
      "wrapJobProducer overrides must be an object declaring only enqueue and delayPolicy",
    );
  }
  assertKnownKeys({
    allowed: ["delayPolicy", "enqueue"],
    value: overrides,
    where: "wrapJobProducer overrides",
  });
  if (overrides.enqueue !== undefined && typeof overrides.enqueue !== "function") {
    throw new TypeError("wrapJobProducer overrides enqueue must be a function");
  }
  const delayPolicy =
    overrides.delayPolicy === undefined
      ? producer.delayPolicy
      : assertDelayPolicy(overrides.delayPolicy, "wrapJobProducer overrides");
  const wrapped: JobProducer<Payloads> = {
    deadLetters: producer.deadLetters,
    delayPolicy,
    drain: producer.drain,
    enqueue:
      overrides.enqueue ??
      ((
        name: keyof Payloads & string,
        payload: Payloads[keyof Payloads & string],
        options?: EnqueueOptions,
      ): Promise<EnqueueResult> => producer.enqueue(name, payload, options)),
    enqueueOccurrence: producer.enqueueOccurrence,
    pendingCount: producer.pendingCount,
  };
  attachOccurrenceEnqueue(wrapped, producer.enqueueOccurrence);
  return wrapped;
}

export interface ResolvedEnqueueOptions {
  delayMs: number;
  id: string | undefined;
  idempotencyKey: string | undefined;
}

export function resolveEnqueueOptions(
  name: string,
  options: EnqueueOptions | undefined,
  policy: JobDelayPolicy,
): ResolvedEnqueueOptions {
  const candidate: unknown = options;
  if (candidate !== undefined && (typeof candidate !== "object" || candidate === null)) {
    throw new TypeError(`job "${name}" enqueue options must be an object`);
  }
  const declared = options ?? {};
  assertKnownKeys({
    allowed: ["delayMs", "id", "idempotencyKey"],
    value: declared,
    where: `job "${name}" enqueue options`,
  });
  const delayMs = declared.delayMs ?? 0;
  if (!Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error(
      `job "${name}" enqueue delayMs must be a non-negative integer number of milliseconds`,
    );
  }
  if (delayMs > policy.maxDelayMs) {
    throw new Error(
      `job "${name}" enqueue delayMs must not exceed ${policy.maxDelayMs} on this transport`,
    );
  }
  if (declared.id !== undefined && (typeof declared.id !== "string" || declared.id === "")) {
    throw new TypeError(`job "${name}" enqueue id must be a non-empty string`);
  }
  if (
    declared.idempotencyKey !== undefined &&
    (typeof declared.idempotencyKey !== "string" ||
      declared.idempotencyKey === "" ||
      declared.idempotencyKey.length > 512)
  ) {
    throw new TypeError(
      `job "${name}" enqueue idempotencyKey must be a non-empty string of at most 512 characters`,
    );
  }
  return { delayMs, id: declared.id, idempotencyKey: declared.idempotencyKey };
}

export function effectiveDelayMs(delayMs: number, policy: JobDelayPolicy): number {
  return policy.rounding === "ceil-to-seconds" ? Math.ceil(delayMs / 1000) * 1000 : delayMs;
}

const OCCURRENCE_HOOK = Symbol.for("kamski.enqueueOccurrence");

export function attachOccurrenceEnqueue(
  queue: object,
  hook: JobProducer["enqueueOccurrence"],
): void {
  Object.defineProperty(queue, OCCURRENCE_HOOK, { value: hook });
}

export function occurrenceEnqueueOf(queue: unknown): JobProducer["enqueueOccurrence"] {
  if (typeof queue !== "object" || queue === null) {
    return null;
  }
  const attached = Reflect.get(queue, OCCURRENCE_HOOK) as unknown;
  if (typeof attached === "function" || attached === null) {
    return attached as JobProducer["enqueueOccurrence"];
  }
  const declared = Reflect.get(queue, "enqueueOccurrence") as unknown;
  return typeof declared === "function" ? (declared as JobProducer["enqueueOccurrence"]) : null;
}

export function duplicateEnqueueResult(
  name: string,
  policy: { onPayloadMismatch: "duplicate" | "reject" },
  entry: { fingerprint: string; id: string },
  fingerprint: string,
  idempotencyKey: string,
): EnqueueResult {
  if (entry.fingerprint !== fingerprint && policy.onPayloadMismatch === "reject") {
    throw new Error(
      `job "${name}" idempotencyKey "${idempotencyKey}" was already used with a different payload`,
    );
  }
  return { id: entry.id, idempotencyKey, kind: "duplicate" };
}

export function assertIdempotencyKeyPresence(
  name: string,
  policy: unknown,
  idempotencyKey: string | null,
): void {
  if (policy !== null && idempotencyKey === null) {
    throw new Error(`job "${name}" declares idempotency, so enqueue must supply idempotencyKey`);
  }
  if (policy === null && idempotencyKey !== null) {
    throw new Error(
      `job "${name}" does not declare idempotency, so enqueue must not supply idempotencyKey`,
    );
  }
}
