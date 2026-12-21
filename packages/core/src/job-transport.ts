import type { JobQueue, QueueBindingLike } from "./job-queue.ts";
import type { JobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export interface JobQueueConsumerDeclaration {
  batchSize?: number;
  batchTimeoutMs?: number;
  deadLetterQueue?: string | false;
  maxConcurrency?: number;
}

export interface ResolvedJobQueueConsumer {
  batchSize: number | null;
  batchTimeoutMs: number | null;
  deadLetterQueue: string | false | null;
  maxConcurrency: number | null;
}

export interface JobProducerFactoryArgs<Ctx, Payloads extends Record<string, unknown>> {
  binding: QueueBindingLike | null;
  ctx(): Promise<Ctx>;
  env: unknown;
  jobs: JobsDeclaration<Ctx, Payloads>;
}

export type JobProducerFactory<Ctx, Payloads extends Record<string, unknown>> = (
  args: JobProducerFactoryArgs<Ctx, Payloads>,
) => JobQueue<Payloads>;

export type JobQueueTransportDeclaration<Ctx, Payloads extends Record<string, unknown>> =
  | {
      concurrency?: number;
      deadLetterRetainMs?: number;
      maxPending?: number;
      transport: "memory";
    }
  | { binding: string; consumer?: JobQueueConsumerDeclaration; transport: "cloudflare" }
  | {
      binding?: string;
      consumer?: JobQueueConsumerDeclaration;
      producer: JobProducerFactory<Ctx, Payloads>;
      transport: "custom";
    };

export interface JobQueueDeclaration<Ctx, Payloads extends Record<string, unknown>> {
  node?: JobQueueTransportDeclaration<Ctx, Payloads>;
  workers?: JobQueueTransportDeclaration<Ctx, Payloads>;
}

export type ResolvedJobQueueTransport<Ctx, Payloads extends Record<string, unknown>> =
  | {
      concurrency: number;
      deadLetterRetainMs: number;
      maxPending: number;
      transport: "memory";
    }
  | { binding: string; consumer: ResolvedJobQueueConsumer; transport: "cloudflare" }
  | {
      binding: string | null;
      consumer: ResolvedJobQueueConsumer | null;
      producer: JobProducerFactory<Ctx, Payloads>;
      transport: "custom";
    };

export interface ResolvedJobQueueDeclaration<Ctx, Payloads extends Record<string, unknown>> {
  node: ResolvedJobQueueTransport<Ctx, Payloads>;
  workers: ResolvedJobQueueTransport<Ctx, Payloads>;
}

export type AnyResolvedJobQueueTransport =
  | {
      concurrency: number;
      deadLetterRetainMs: number;
      maxPending: number;
      transport: "memory";
    }
  | { binding: string; consumer: ResolvedJobQueueConsumer; transport: "cloudflare" }
  | {
      binding: string | null;
      consumer: ResolvedJobQueueConsumer | null;
      producer(args: never): JobQueue;
      transport: "custom";
    };

export interface AnyResolvedJobQueueDeclaration {
  node: AnyResolvedJobQueueTransport;
  workers: AnyResolvedJobQueueTransport;
}

export const DEFAULT_JOB_QUEUE_BINDING = "JOBS";
export const DEFAULT_MEMORY_CONCURRENCY = 1;
export const DEFAULT_MEMORY_MAX_PENDING = 10_000;
export const DEFAULT_DEAD_LETTER_RETAIN_MS = 345_600_000;
export const MIN_DEAD_LETTER_RETAIN_MS = 60_000;
export const MAX_DEAD_LETTER_RETAIN_MS = 1_209_600_000;

const BINDING_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const RESERVED_BINDING_NAMES = new Set(["ASSETS", "__proto__", "constructor", "prototype"]);
const QUEUE_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(
        `${where} has an unknown field "${key}": known fields are ${allowed.join(", ")}`,
      );
    }
  }
}

function assertBindingName(where: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(
      `${where} binding must be a binding name string such as "JOBS": the jobs declaration names the queue binding once and the build generates it from there`,
    );
  }
  if (!BINDING_NAME.test(value) || RESERVED_BINDING_NAMES.has(value)) {
    throw new Error(
      `${where} binding ${JSON.stringify(value)} must be a binding name (letters, digits, and underscores, not starting with a digit) other than the reserved names ASSETS, __proto__, constructor, and prototype`,
    );
  }
  return value;
}

function assertIntegerRange(args: {
  field: string;
  max: number;
  min: number;
  value: unknown;
  where: string;
}): number {
  const { field, max, min, value, where } = args;
  if (typeof value !== "number") {
    throw new TypeError(`${where} ${field} must be an integer from ${min} to ${max}`);
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${where} ${field} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function resolveConsumer(where: string, value: unknown): ResolvedJobQueueConsumer {
  if (value === undefined) {
    return Object.freeze({
      batchSize: null,
      batchTimeoutMs: null,
      deadLetterQueue: null,
      maxConcurrency: null,
    });
  }
  if (!isRecord(value)) {
    throw new TypeError(`${where} consumer must be an object`);
  }
  assertKnownKeys(
    value,
    ["batchSize", "batchTimeoutMs", "deadLetterQueue", "maxConcurrency"],
    `${where} consumer`,
  );
  const batchTimeoutMs =
    value.batchTimeoutMs === undefined
      ? null
      : assertIntegerRange({
          field: "consumer batchTimeoutMs",
          max: 60_000,
          min: 0,
          value: value.batchTimeoutMs,
          where,
        });
  if (batchTimeoutMs !== null && batchTimeoutMs % 1000 !== 0) {
    throw new Error(
      `${where} consumer batchTimeoutMs must be a whole number of seconds in milliseconds: the Cloudflare consumer batch timeout is declared in seconds`,
    );
  }
  let deadLetterQueue: string | false | null = null;
  if (value.deadLetterQueue !== undefined) {
    if (value.deadLetterQueue === false) {
      deadLetterQueue = false;
    } else if (
      typeof value.deadLetterQueue === "string" &&
      value.deadLetterQueue.length <= 63 &&
      QUEUE_NAME.test(value.deadLetterQueue)
    ) {
      ({ deadLetterQueue } = value as { deadLetterQueue: string });
    } else {
      throw new Error(
        `${where} consumer deadLetterQueue must be false or a queue name (lowercase letters, digits, and internal hyphens, at most 63 characters)`,
      );
    }
  }
  return Object.freeze({
    batchSize:
      value.batchSize === undefined
        ? null
        : assertIntegerRange({
            field: "consumer batchSize",
            max: 100,
            min: 1,
            value: value.batchSize,
            where,
          }),
    batchTimeoutMs,
    deadLetterQueue,
    maxConcurrency:
      value.maxConcurrency === undefined
        ? null
        : assertIntegerRange({
            field: "consumer maxConcurrency",
            max: 250,
            min: 1,
            value: value.maxConcurrency,
            where,
          }),
  });
}

function resolveTransport<Ctx, Payloads extends Record<string, unknown>>(
  runtime: "node" | "workers",
  value: unknown,
): ResolvedJobQueueTransport<Ctx, Payloads> {
  const where = `defineJobs queue.${runtime}`;
  if (value === undefined) {
    return runtime === "node"
      ? Object.freeze({
          concurrency: DEFAULT_MEMORY_CONCURRENCY,
          deadLetterRetainMs: DEFAULT_DEAD_LETTER_RETAIN_MS,
          maxPending: DEFAULT_MEMORY_MAX_PENDING,
          transport: "memory" as const,
        })
      : Object.freeze({
          binding: DEFAULT_JOB_QUEUE_BINDING,
          consumer: resolveConsumer(where, value),
          transport: "cloudflare" as const,
        });
  }
  if (!isRecord(value)) {
    throw new TypeError(`${where} must declare a transport object such as { transport: "memory" }`);
  }
  if (value.transport === "memory") {
    assertKnownKeys(value, ["concurrency", "deadLetterRetainMs", "maxPending", "transport"], where);
    return Object.freeze({
      concurrency:
        value.concurrency === undefined
          ? DEFAULT_MEMORY_CONCURRENCY
          : assertIntegerRange({
              field: "concurrency",
              max: 100,
              min: 1,
              value: value.concurrency,
              where,
            }),
      deadLetterRetainMs:
        value.deadLetterRetainMs === undefined
          ? DEFAULT_DEAD_LETTER_RETAIN_MS
          : assertIntegerRange({
              field: "deadLetterRetainMs",
              max: MAX_DEAD_LETTER_RETAIN_MS,
              min: MIN_DEAD_LETTER_RETAIN_MS,
              value: value.deadLetterRetainMs,
              where,
            }),
      maxPending:
        value.maxPending === undefined
          ? DEFAULT_MEMORY_MAX_PENDING
          : assertIntegerRange({
              field: "maxPending",
              max: 1_000_000,
              min: 1,
              value: value.maxPending,
              where,
            }),
      transport: "memory" as const,
    });
  }
  if (value.transport === "cloudflare") {
    if (runtime === "node") {
      throw new Error(
        `${where} transport "cloudflare" runs on Workers only: declare the node transport as "memory" or "custom", and the workers transport as "cloudflare"`,
      );
    }
    assertKnownKeys(value, ["binding", "consumer", "transport"], where);
    return Object.freeze({
      binding: assertBindingName(where, value.binding),
      consumer: resolveConsumer(where, value.consumer),
      transport: "cloudflare" as const,
    });
  }
  if (value.transport === "custom") {
    assertKnownKeys(value, ["binding", "consumer", "producer", "transport"], where);
    if (typeof value.producer !== "function") {
      throw new TypeError(
        `${where} transport "custom" must declare producer as a function returning the queue producer`,
      );
    }
    if (runtime === "node" && (value.binding !== undefined || value.consumer !== undefined)) {
      throw new Error(
        `${where} transport "custom" on node has no queue binding or consumer: binding and consumer declare the generated Cloudflare queue and belong to queue.workers`,
      );
    }
    if (value.consumer !== undefined && value.binding === undefined) {
      throw new Error(
        `${where} transport "custom" consumer needs a binding: declare binding naming the generated Cloudflare queue the consumer reads from`,
      );
    }
    return Object.freeze({
      binding: value.binding === undefined ? null : assertBindingName(where, value.binding),
      consumer: value.binding === undefined ? null : resolveConsumer(where, value.consumer),
      producer: value.producer as unknown as JobProducerFactory<Ctx, Payloads>,
      transport: "custom" as const,
    });
  }
  throw new Error(
    `${where} transport must be "memory", "cloudflare", or "custom": ${JSON.stringify(value.transport)}`,
  );
}

export function resolveJobQueueDeclaration<Ctx, Payloads extends Record<string, unknown>>(
  value: JobQueueDeclaration<Ctx, Payloads> | undefined,
): ResolvedJobQueueDeclaration<Ctx, Payloads> {
  if (value !== undefined && !isRecord(value)) {
    throw new TypeError(
      'defineJobs queue must declare the transports per runtime, such as { node: { transport: "memory" }, workers: { transport: "cloudflare", binding: "JOBS" } }',
    );
  }
  if (value !== undefined && "deadLetterRetainMs" in value) {
    throw new Error(
      'defineJobs queue deadLetterRetainMs belongs to the memory transport declaration, such as queue: { node: { transport: "memory", deadLetterRetainMs: 604800000 } }: Cloudflare queue retention is a queue-side setting that kamski does not declare, so the cloudflare and custom transports have no deadLetterRetainMs field',
    );
  }
  if (value !== undefined) {
    assertKnownKeys(value, ["node", "workers"], "defineJobs queue");
  }
  return Object.freeze({
    node: resolveTransport<Ctx, Payloads>("node", value?.node),
    workers: resolveTransport<Ctx, Payloads>("workers", value?.workers),
  });
}

export function jobQueueBindingOf(queue: AnyResolvedJobQueueDeclaration): {
  binding: string;
  consumer: ResolvedJobQueueConsumer;
  deadLetterBinding: string | null;
} | null {
  const { workers } = queue;
  if (workers.transport === "cloudflare") {
    return {
      binding: workers.binding,
      consumer: workers.consumer,
      deadLetterBinding:
        workers.consumer.deadLetterQueue === false ? null : `${workers.binding}_DLQ`,
    };
  }
  if (workers.transport === "custom" && workers.binding !== null && workers.consumer !== null) {
    return {
      binding: workers.binding,
      consumer: workers.consumer,
      deadLetterBinding:
        workers.consumer.deadLetterQueue === false ? null : `${workers.binding}_DLQ`,
    };
  }
  return null;
}

export function memoryDeadLetterRetainMs(
  queue: AnyResolvedJobQueueDeclaration,
  explicit: number | undefined,
): number {
  if (explicit !== undefined) {
    if (
      !Number.isInteger(explicit) ||
      explicit < MIN_DEAD_LETTER_RETAIN_MS ||
      explicit > MAX_DEAD_LETTER_RETAIN_MS
    ) {
      throw new Error(
        `job queue deadLetterRetainMs must be an integer from ${MIN_DEAD_LETTER_RETAIN_MS} to ${MAX_DEAD_LETTER_RETAIN_MS}`,
      );
    }
    return explicit;
  }
  if (queue.node.transport === "memory") {
    return queue.node.deadLetterRetainMs;
  }
  if (queue.workers.transport === "memory") {
    return queue.workers.deadLetterRetainMs;
  }
  return DEFAULT_DEAD_LETTER_RETAIN_MS;
}
