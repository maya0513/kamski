import { assertKnownKeys } from "./assert.ts";
import type { QueueBindingLike } from "./bindings.ts";
import type { JobProducer } from "./job-queue.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";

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

export interface JobProducerFactoryArgs<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  binding: QueueBindingLike | null;
  ctx(): Promise<Ctx>;
  env: unknown;
  jobs: AnyJobsDeclaration;
  payloads?: Payloads;
}

export type JobProducerFactory<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> = (args: JobProducerFactoryArgs<Ctx, Payloads>) => JobProducer<Payloads>;

export type JobQueueTransportDeclaration<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> =
  | {
      concurrency?: number;
      deadLetterRetainMs?: number;
      maxPending?: number;
      transport: "memory";
    }
  | {
      binding: string;
      consumer?: JobQueueConsumerDeclaration;
      transport: "cloudflare";
    }
  | {
      binding?: string;
      consumer?: JobQueueConsumerDeclaration;
      producer: JobProducerFactory<Ctx, Payloads>;
      transport: "custom";
    };

export interface JobQueueDeclaration<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  node?: JobQueueTransportDeclaration<Ctx, Payloads>;
  workers?: JobQueueTransportDeclaration<Ctx, Payloads>;
}

export type ResolvedJobQueueTransport<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> =
  | {
      concurrency: number;
      deadLetterRetainMs: number;
      maxPending: number;
      transport: "memory";
    }
  | {
      binding: string;
      consumer: ResolvedJobQueueConsumer;
      transport: "cloudflare";
    }
  | {
      binding: string | null;
      consumer: ResolvedJobQueueConsumer | null;
      producer: JobProducerFactory<Ctx, Payloads>;
      transport: "custom";
    };

export interface ResolvedJobQueueDeclaration<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  node: ResolvedJobQueueTransport<Ctx, Payloads>;
  workers: ResolvedJobQueueTransport<Ctx, Payloads>;
}

export type AnyResolvedJobQueueTransport = ResolvedJobQueueTransport<never>;
export type AnyResolvedJobQueueDeclaration = ResolvedJobQueueDeclaration<
  never,
  Record<string, never>
>;

export const DEFAULT_DEAD_LETTER_RETAIN_MS = 345_600_000;

const RESERVED_BINDINGS = new Set(["ASSETS", "DB", "KV", "R2"]);

function integerInRange(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  message: string,
): number {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || (resolved as number) < min || (resolved as number) > max) {
    throw new Error(message);
  }
  return resolved as number;
}

export function assertDeadLetterRetainMs(value: unknown): number {
  return integerInRange(
    value,
    DEFAULT_DEAD_LETTER_RETAIN_MS,
    60_000,
    1_209_600_000,
    "deadLetterRetainMs must be an integer from 60000 to 1209600000",
  );
}

function resolveConsumer(
  consumer: JobQueueConsumerDeclaration | undefined,
  where: string,
): ResolvedJobQueueConsumer {
  const candidate: unknown = consumer;
  if (candidate !== undefined && (typeof candidate !== "object" || candidate === null)) {
    throw new TypeError(`${where} consumer must be an object`);
  }
  const declared = consumer ?? {};
  assertKnownKeys({
    allowed: ["batchSize", "batchTimeoutMs", "deadLetterQueue", "maxConcurrency"],
    value: declared,
    where: `${where} consumer`,
  });
  const batchSize =
    declared.batchSize === undefined
      ? null
      : integerInRange(
          declared.batchSize,
          0,
          1,
          100,
          `${where} consumer batchSize must be an integer from 1 to 100`,
        );
  let batchTimeoutMs: number | null = null;
  if (declared.batchTimeoutMs !== undefined) {
    batchTimeoutMs = integerInRange(
      declared.batchTimeoutMs,
      0,
      0,
      60_000,
      `${where} consumer batchTimeoutMs must be a whole number of seconds from 0 to 60000`,
    );
    if (batchTimeoutMs % 1000 !== 0) {
      throw new Error(`${where} consumer batchTimeoutMs must be a whole number of seconds`);
    }
  }
  const maxConcurrency =
    declared.maxConcurrency === undefined
      ? null
      : integerInRange(
          declared.maxConcurrency,
          0,
          1,
          250,
          `${where} consumer maxConcurrency must be an integer from 1 to 250`,
        );
  let deadLetterQueue: string | false | null = null;
  if (declared.deadLetterQueue !== undefined) {
    if (
      declared.deadLetterQueue !== false &&
      (typeof declared.deadLetterQueue !== "string" ||
        !/^[a-z0-9][a-z0-9-]*$/u.test(declared.deadLetterQueue))
    ) {
      throw new Error(
        `${where} consumer deadLetterQueue must be false or a queue name of lowercase letters, digits, and hyphens`,
      );
    }
    ({ deadLetterQueue } = declared);
  }
  return { batchSize, batchTimeoutMs, deadLetterQueue, maxConcurrency };
}

function assertBindingName(value: unknown, where: string): string {
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error(`${where} binding must be a binding name such as "JOBS"`);
  }
  if (RESERVED_BINDINGS.has(value)) {
    throw new Error(
      `${where} binding "${value}" is one of the reserved names ASSETS, DB, KV, and R2: declare a distinct queue binding name`,
    );
  }
  return value;
}

function resolveTransport<Ctx, Payloads extends Record<string, unknown>>(
  declared: JobQueueTransportDeclaration<Ctx, Payloads> | undefined,
  runtime: "node" | "workers",
): ResolvedJobQueueTransport<Ctx, Payloads> {
  const where = `defineJobs queue.${runtime}`;
  if (declared === undefined) {
    return runtime === "node"
      ? {
          concurrency: 1,
          deadLetterRetainMs: DEFAULT_DEAD_LETTER_RETAIN_MS,
          maxPending: 10_000,
          transport: "memory",
        }
      : {
          binding: "JOBS",
          consumer: {
            batchSize: null,
            batchTimeoutMs: null,
            deadLetterQueue: null,
            maxConcurrency: null,
          },
          transport: "cloudflare",
        };
  }
  const candidate: unknown = declared;
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    throw new TypeError(`${where} must declare a transport object`);
  }
  const { transport } = declared as { transport?: unknown };
  if (transport !== "memory" && transport !== "cloudflare" && transport !== "custom") {
    throw new Error(`${where} transport must be "memory", "cloudflare", or "custom"`);
  }
  if (transport === "memory") {
    assertKnownKeys({
      allowed: ["concurrency", "deadLetterRetainMs", "maxPending", "transport"],
      value: declared,
      where,
    });
    const memory = declared as Extract<
      JobQueueTransportDeclaration<Ctx, Payloads>,
      { transport: "memory" }
    >;
    return {
      concurrency: integerInRange(
        memory.concurrency,
        1,
        1,
        100,
        `${where} concurrency must be an integer from 1 to 100`,
      ),
      deadLetterRetainMs: assertDeadLetterRetainMs(memory.deadLetterRetainMs),
      maxPending: integerInRange(
        memory.maxPending,
        10_000,
        1,
        1_000_000,
        `${where} maxPending must be an integer from 1 to 1000000`,
      ),
      transport: "memory",
    };
  }
  if (transport === "cloudflare") {
    if (runtime === "node") {
      throw new Error(
        `${where} transport "cloudflare" runs on Workers only: declare it under queue.workers`,
      );
    }
    assertKnownKeys({
      allowed: ["binding", "consumer", "transport"],
      value: declared,
      where,
    });
    const cloudflare = declared as Extract<
      JobQueueTransportDeclaration<Ctx, Payloads>,
      { transport: "cloudflare" }
    >;
    return {
      binding: assertBindingName(cloudflare.binding, where),
      consumer: resolveConsumer(cloudflare.consumer, where),
      transport: "cloudflare",
    };
  }
  assertKnownKeys({
    allowed: ["binding", "consumer", "producer", "transport"],
    value: declared,
    where,
  });
  const custom = declared as Extract<
    JobQueueTransportDeclaration<Ctx, Payloads>,
    { transport: "custom" }
  >;
  if (typeof custom.producer !== "function") {
    throw new TypeError(`${where} custom transport must declare producer as a function`);
  }
  if (runtime === "node" && (custom.binding !== undefined || custom.consumer !== undefined)) {
    throw new Error(
      `${where} custom transport on node has no queue binding or consumer: declare binding and consumer under queue.workers`,
    );
  }
  if (custom.consumer !== undefined && custom.binding === undefined) {
    throw new Error(`${where} custom transport consumer needs a binding`);
  }
  return {
    binding: custom.binding === undefined ? null : assertBindingName(custom.binding, where),
    consumer: custom.binding === undefined ? null : resolveConsumer(custom.consumer, where),
    producer: custom.producer,
    transport: "custom",
  };
}

export function resolveJobQueueDeclaration<Ctx, Payloads extends Record<string, unknown>>(
  queue: JobQueueDeclaration<Ctx, Payloads> | undefined,
): ResolvedJobQueueDeclaration<Ctx, Payloads> {
  const candidate: unknown = queue;
  if (
    candidate !== undefined &&
    (typeof candidate !== "object" || candidate === null || Array.isArray(candidate))
  ) {
    throw new TypeError(
      "defineJobs queue must declare the transports per runtime: { node, workers }",
    );
  }
  const declared = queue ?? {};
  if (Object.hasOwn(declared, "deadLetterRetainMs")) {
    throw new Error(
      "defineJobs queue deadLetterRetainMs belongs to the memory transport declaration: declare it as queue.node.deadLetterRetainMs or queue.workers.deadLetterRetainMs; Cloudflare queue retention is a queue-side setting that kamski does not declare",
    );
  }
  assertKnownKeys({
    allowed: ["node", "workers"],
    value: declared,
    where: "defineJobs queue",
  });
  return {
    node: resolveTransport(declared.node, "node"),
    workers: resolveTransport(declared.workers, "workers"),
  };
}

export function jobQueueBindingOf(queue: ResolvedJobQueueDeclaration): {
  binding: string;
  consumer: ResolvedJobQueueConsumer;
  deadLetterBinding: string | null;
} | null {
  const { workers } = queue;
  if (workers.transport === "memory") {
    return null;
  }
  if (workers.binding === null || workers.consumer === null) {
    return null;
  }
  return {
    binding: workers.binding,
    consumer: workers.consumer,
    deadLetterBinding: workers.consumer.deadLetterQueue === false ? null : `${workers.binding}_DLQ`,
  };
}
