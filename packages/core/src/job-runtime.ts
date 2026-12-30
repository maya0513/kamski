import { queueBinding, type QueueBindingLike } from "./bindings.ts";
import { createQueueProducer } from "./jobs-cloudflare.ts";
import { createMemoryJobQueue } from "./jobs-memory.ts";
import {
  assertJobProducer,
  attachOccurrenceEnqueue,
  type JobProducer,
  type JobQueue,
} from "./job-queue.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";

export interface JobQueueRuntime<Payloads extends Record<string, unknown>> {
  deadLetters: (() => DeadLetter[]) | null;
  drain: (() => Promise<void>) | null;
  pendingCount: (() => number) | null;
  queue: JobQueue<Payloads>;
}

function createProducer<Ctx, Payloads extends Record<string, unknown>>(
  args: {
    bindingSource?: unknown;
    ctx(): Promise<Ctx> | Ctx;
    env: unknown;
    onError?: ((error: unknown, job: { name: string }) => void) | undefined;
    runtime: "node" | "workers";
  },
  jobs: AnyJobsDeclaration,
): JobProducer<Payloads> {
  const transport = jobs.queue[args.runtime];
  if (transport.transport === "memory") {
    return createMemoryJobQueue({
      concurrency: transport.concurrency,
      ctx: (): Promise<Ctx> | Ctx => args.ctx(),
      deadLetterRetainMs: transport.deadLetterRetainMs,
      jobs,
      maxPending: transport.maxPending,
      onError: args.onError,
    }) as JobProducer<Payloads>;
  }
  if (transport.transport === "cloudflare") {
    return createQueueProducer<Payloads>(
      queueBinding(args.bindingSource ?? args.env, transport.binding),
      jobs,
    );
  }
  const binding: QueueBindingLike | null =
    transport.binding === null
      ? null
      : queueBinding(args.bindingSource ?? args.env, transport.binding);
  const created = transport.producer({
    binding,
    ctx: async (): Promise<Ctx> => args.ctx(),
    env: args.env,
    jobs,
  });
  return assertJobProducer<Payloads>(created, "producer return value");
}

export function createJobQueueRuntime<Ctx, Payloads extends Record<string, unknown>>(args: {
  bindingSource?: unknown;
  ctx(): Promise<Ctx> | Ctx;
  env: unknown;
  jobs: AnyJobsDeclaration;
  onError?: ((error: unknown, job: { name: string }) => void) | undefined;
  runtime: "node" | "workers";
}): JobQueueRuntime<Payloads> {
  const jobs = assertJobsDeclaration(args.jobs, "createJobQueueRuntime jobs");
  const runtimeCandidate: unknown = args.runtime;
  if (runtimeCandidate !== "node" && runtimeCandidate !== "workers") {
    throw new Error('createJobQueueRuntime runtime must be "node" or "workers"');
  }
  const producer = createProducer<Ctx, Payloads>(args, jobs);
  const queue: JobQueue<Payloads> = {
    delayPolicy: producer.delayPolicy,
    enqueue: (name, payload, options) => producer.enqueue(name, payload, options),
  };
  attachOccurrenceEnqueue(queue, producer.enqueueOccurrence);
  return {
    deadLetters: producer.deadLetters,
    drain: producer.drain,
    pendingCount: producer.pendingCount,
    queue,
  };
}

export function attachJobQueue<Ctx, Payloads extends Record<string, unknown>>(args: {
  bindingSource?: unknown;
  ctx: Ctx;
  ctxForJobs?(): Promise<Ctx> | Ctx;
  env: unknown;
  jobs: AnyJobsDeclaration<Ctx, Payloads> | null;
  onError?: ((error: unknown, job: { name: string }) => void) | undefined;
  runtime: "node" | "workers";
}): { ctx: Ctx; runtime: JobQueueRuntime<Payloads> | null } {
  if (args.jobs === null) {
    return { ctx: args.ctx, runtime: null };
  }
  if (typeof args.ctx !== "object" || args.ctx === null) {
    throw new TypeError("attachJobQueue ctx must be an object");
  }
  if ("jobQueue" in (args.ctx as Record<string, unknown>)) {
    throw new Error(
      "ctx already declares jobQueue: remove it so the runtime can attach the declared queue",
    );
  }
  const runtime = createJobQueueRuntime({
    bindingSource: args.bindingSource,
    ctx: (): Promise<Ctx> | Ctx => (args.ctxForJobs === undefined ? args.ctx : args.ctxForJobs()),
    env: args.env,
    jobs: args.jobs,
    onError: args.onError,
    runtime: args.runtime,
  });
  Object.defineProperty(args.ctx as Record<string, unknown>, "jobQueue", {
    configurable: true,
    enumerable: true,
    value: runtime.queue,
    writable: true,
  });
  return { ctx: args.ctx, runtime };
}
