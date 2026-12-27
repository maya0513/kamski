import { assertKnownKeys } from "./assert.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { isRecord } from "./record.ts";

export interface EnqueueOptions {
  delayMs?: number;
  id?: string;
  idempotencyKey?: string;
}

export interface JobDelayPolicy {
  maxDelayMs: number;
  rounding: "ceil-to-seconds" | "exact";
}

export type EnqueueResult =
  | { effectiveDelayMs: number; id: string; kind: "enqueued" }
  | { id: string; idempotencyKey: string; kind: "duplicate" };

export interface QueueBindingLike {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
}

export interface JobQueue<Payloads extends Record<string, unknown> = Record<string, unknown>> {
  delayPolicy: JobDelayPolicy;
  enqueue<Name extends keyof Payloads>(
    name: Name,
    payload: Payloads[Name],
    options?: EnqueueOptions,
  ): Promise<EnqueueResult>;
}

export type JobQueueCtx<Ctx, Payloads extends Record<string, unknown>> = Ctx & {
  jobQueue: JobQueue<Payloads>;
};

export const MEMORY_JOB_DELAY_POLICY: JobDelayPolicy = Object.freeze({
  maxDelayMs: 2_147_483_647,
  rounding: "exact",
});

export const CLOUDFLARE_JOB_DELAY_POLICY: JobDelayPolicy = Object.freeze({
  maxDelayMs: 43_200_000,
  rounding: "ceil-to-seconds",
});

export function resolveEnqueueOptions(
  options: EnqueueOptions,
  policy: JobDelayPolicy,
): { delayMs: number; id: string; idempotencyKey: string | null } {
  if (!isRecord(options)) {
    throw new TypeError("enqueue options must be an object");
  }
  assertKnownKeys({
    allowed: ["delayMs", "id", "idempotencyKey"],
    value: options,
    where: "enqueue options",
  });
  const delayMs = options.delayMs ?? 0;
  if (typeof delayMs !== "number") {
    throw new TypeError("enqueue delayMs must be a non-negative integer");
  }
  if (!Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error("enqueue delayMs must be a non-negative integer");
  }
  if (delayMs > policy.maxDelayMs) {
    throw new Error(
      `enqueue delayMs must not exceed ${policy.maxDelayMs} on this transport: the queue delayPolicy declares the limit and rounding`,
    );
  }
  if (options.id !== undefined && typeof options.id !== "string") {
    throw new TypeError("enqueue id must be a non-empty string");
  }
  if (options.id === "") {
    throw new Error("enqueue id must be a non-empty string");
  }
  if (options.idempotencyKey !== undefined && typeof options.idempotencyKey !== "string") {
    throw new TypeError(
      "enqueue idempotencyKey must be a non-empty string of at most 512 characters",
    );
  }
  if (
    options.idempotencyKey === "" ||
    (options.idempotencyKey !== undefined && options.idempotencyKey.length > 512)
  ) {
    throw new Error("enqueue idempotencyKey must be a non-empty string of at most 512 characters");
  }
  return {
    delayMs: policy.rounding === "ceil-to-seconds" ? Math.ceil(delayMs / 1000) * 1000 : delayMs,
    id: options.id ?? crypto.randomUUID(),
    idempotencyKey: options.idempotencyKey ?? null,
  };
}

export interface OccurrenceEnqueueRequest {
  idempotencyKey: string | null;
  name: string;
  occurrenceId: string;
  overlap: "allow" | "skip";
  payload: unknown;
  scheduleId: string;
  scheduledTime: number;
}

export type OccurrenceEnqueueResult =
  | { id: string; kind: "enqueued" }
  | { id: string; kind: "duplicate" }
  | { id: string; kind: "skipped-overlap" };

export const ENQUEUE_OCCURRENCE: unique symbol = Symbol("kamski.enqueueOccurrence");

export interface OccurrenceJobQueue {
  [ENQUEUE_OCCURRENCE](request: OccurrenceEnqueueRequest): Promise<OccurrenceEnqueueResult>;
}

export function occurrenceEnqueueOf(queue: unknown): OccurrenceJobQueue | null {
  if (!isRecord(queue)) {
    return null;
  }
  const method: unknown = Reflect.get(queue, ENQUEUE_OCCURRENCE);
  return typeof method === "function" ? (queue as unknown as OccurrenceJobQueue) : null;
}

export interface JobProducer<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> extends JobQueue<Payloads> {
  deadLetters: (() => readonly DeadLetter[]) | null;
  drain: (() => Promise<void>) | null;
  enqueueOccurrence:
    | ((request: OccurrenceEnqueueRequest) => Promise<OccurrenceEnqueueResult>)
    | null;
  pendingCount: (() => number) | null;
}

const JOB_PRODUCER_FIELDS = [
  "deadLetters",
  "delayPolicy",
  "drain",
  "enqueue",
  "enqueueOccurrence",
  "pendingCount",
] as const;

const JOB_PRODUCER_HOOKS = ["deadLetters", "drain", "enqueueOccurrence", "pendingCount"] as const;

function producerRemedy(field: string): string {
  return (JOB_PRODUCER_HOOKS as readonly string[]).includes(field)
    ? `declare ${field}: null for a send-only producer, return the producer from createMemoryJobQueue or createQueueProducer, or delegate with wrapJobProducer`
    : `return the producer from createMemoryJobQueue or createQueueProducer, or delegate with wrapJobProducer and override only enqueue and delayPolicy`;
}

function assertJobDelayPolicy(value: unknown, where: string): void {
  if (!isRecord(value)) {
    throw new TypeError(
      `${where} delayPolicy must be an object declaring maxDelayMs and rounding, such as MEMORY_JOB_DELAY_POLICY or CLOUDFLARE_JOB_DELAY_POLICY`,
    );
  }
  assertKnownKeys({ allowed: ["maxDelayMs", "rounding"], value, where: `${where} delayPolicy` });
  if (!Number.isInteger(value.maxDelayMs) || (value.maxDelayMs as number) < 0) {
    throw new TypeError(`${where} delayPolicy maxDelayMs must be a non-negative integer`);
  }
  if (value.rounding !== "ceil-to-seconds" && value.rounding !== "exact") {
    throw new TypeError(`${where} delayPolicy rounding must be "ceil-to-seconds" or "exact"`);
  }
}

export function assertJobProducer<Payloads extends Record<string, unknown>>(
  value: unknown,
  where: string,
): JobProducer<Payloads> {
  if (!isRecord(value)) {
    throw new TypeError(
      `${where} must be a job producer object declaring deadLetters, delayPolicy, drain, enqueue, enqueueOccurrence, and pendingCount: ${producerRemedy("drain")}`,
    );
  }
  assertKnownKeys({ allowed: JOB_PRODUCER_FIELDS, value, where });
  for (const field of JOB_PRODUCER_FIELDS) {
    if (!(field in value)) {
      throw new TypeError(
        `${where} is missing the "${field}" field: a job producer declares every hook so none goes quiet by accident, so ${producerRemedy(field)}`,
      );
    }
  }
  if (typeof value.enqueue !== "function") {
    throw new TypeError(`${where} enqueue must be a function: ${producerRemedy("enqueue")}`);
  }
  assertJobDelayPolicy(value.delayPolicy, where);
  for (const field of JOB_PRODUCER_HOOKS) {
    if (typeof value[field] !== "function" && value[field] !== null) {
      throw new TypeError(`${where} ${field} must be a function or null: ${producerRemedy(field)}`);
    }
  }
  return value as unknown as JobProducer<Payloads>;
}

export interface JobProducerOverrides<Payloads extends Record<string, unknown>> {
  delayPolicy?: JobDelayPolicy;
  enqueue?: JobQueue<Payloads>["enqueue"];
}

export function wrapJobProducer<Payloads extends Record<string, unknown>>(
  producer: JobProducer<Payloads>,
  overrides: JobProducerOverrides<Payloads> = {},
): JobProducer<Payloads> {
  const base = assertJobProducer<Payloads>(producer, "wrapJobProducer producer");
  if (!isRecord(overrides)) {
    throw new TypeError(
      "wrapJobProducer overrides must be an object declaring only enqueue and delayPolicy",
    );
  }
  assertKnownKeys({
    allowed: ["delayPolicy", "enqueue"],
    value: overrides,
    where: "wrapJobProducer overrides",
  });
  if ("enqueue" in overrides && typeof overrides.enqueue !== "function") {
    throw new TypeError("wrapJobProducer overrides enqueue must be a function");
  }
  if ("delayPolicy" in overrides) {
    assertJobDelayPolicy(overrides.delayPolicy, "wrapJobProducer overrides");
  }
  const checked = overrides as JobProducerOverrides<Payloads>,
    { deadLetters, drain, enqueueOccurrence, pendingCount } = base,
    wrapped: JobProducer<Payloads> = {
      deadLetters:
        deadLetters === null ? null : (): readonly DeadLetter[] => deadLetters.call(base),
      delayPolicy: checked.delayPolicy ?? base.delayPolicy,
      drain: drain === null ? null : async (): Promise<void> => drain.call(base),
      enqueue:
        checked.enqueue ??
        (async (name, payload, options): Promise<EnqueueResult> =>
          base.enqueue(name, payload, options)),
      enqueueOccurrence:
        enqueueOccurrence === null
          ? null
          : async (request: OccurrenceEnqueueRequest): Promise<OccurrenceEnqueueResult> =>
              enqueueOccurrence.call(base, request),
      pendingCount: pendingCount === null ? null : (): number => pendingCount.call(base),
    };
  return assertJobProducer<Payloads>(wrapped, "wrapJobProducer return value");
}
