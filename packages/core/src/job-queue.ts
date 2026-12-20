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

function assertKnownKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(
        `enqueue options has an unknown field "${key}": known fields are ${allowed.join(", ")}`,
      );
    }
  }
}

export function resolveEnqueueOptions(
  options: EnqueueOptions,
  policy: JobDelayPolicy,
): { delayMs: number; id: string; idempotencyKey: string | null } {
  if (!isRecord(options)) {
    throw new TypeError("enqueue options must be an object");
  }
  assertKnownKeys(options, ["delayMs", "id", "idempotencyKey"]);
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
