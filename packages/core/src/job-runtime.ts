import { queueBinding } from "./bindings.ts";
import {
  ENQUEUE_OCCURRENCE,
  occurrenceEnqueueOf,
  type JobQueue,
  type JobQueueCtx,
} from "./job-queue.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { createQueueProducer } from "./jobs-cloudflare.ts";
import { createMemoryJobQueue } from "./jobs-memory.ts";
import type { AnyJobsDeclaration, JobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export interface JobQueueRuntime<Payloads extends Record<string, unknown>> {
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  pendingCount(): number;
  queue: JobQueue<Payloads>;
}

export function narrowJobQueue<Payloads extends Record<string, unknown>>(
  queue: JobQueue<Payloads>,
): JobQueue<Payloads> {
  const occurrence = occurrenceEnqueueOf(queue),
    narrow: JobQueue<Payloads> = {
      delayPolicy: queue.delayPolicy,
      enqueue: async (name, payload, options) => queue.enqueue(name, payload, options),
    };
  if (occurrence !== null) {
    Object.defineProperty(narrow, ENQUEUE_OCCURRENCE, {
      value: async (request: Parameters<(typeof occurrence)[typeof ENQUEUE_OCCURRENCE]>[0]) =>
        occurrence[ENQUEUE_OCCURRENCE](request),
    });
  }
  return narrow;
}

function runtimeOf<Payloads extends Record<string, unknown>>(
  queue: JobQueue<Payloads>,
): JobQueueRuntime<Payloads> {
  const candidate = queue as unknown as {
    deadLetters?(): readonly DeadLetter[];
    drain?(): Promise<void>;
    pendingCount?(): number;
  };
  return {
    deadLetters: (): readonly DeadLetter[] => candidate.deadLetters?.() ?? [],
    drain: async (): Promise<void> => {
      await candidate.drain?.();
    },
    pendingCount: (): number => candidate.pendingCount?.() ?? 0,
    queue: narrowJobQueue(queue),
  };
}

export function createJobQueueRuntime<Ctx, Payloads extends Record<string, unknown>>(args: {
  ctx(): Promise<Ctx>;
  env: unknown;
  jobs: AnyJobsDeclaration<Ctx>;
  runtime: "node" | "workers";
}): JobQueueRuntime<Payloads> {
  const transport = args.jobs.queue[args.runtime];
  if (transport.transport === "memory") {
    return runtimeOf(
      createMemoryJobQueue({
        concurrency: transport.concurrency,
        ctx: async () => args.ctx(),
        deadLetterRetainMs: transport.deadLetterRetainMs,
        jobs: args.jobs as JobsDeclaration<Ctx, Payloads>,
        maxPending: transport.maxPending,
      }),
    );
  }
  if (transport.transport === "cloudflare") {
    return runtimeOf(
      createQueueProducer(
        queueBinding(args.env, transport.binding),
        args.jobs as JobsDeclaration<Ctx, Payloads>,
      ),
    );
  }
  const binding = transport.binding === null ? null : queueBinding(args.env, transport.binding),
    producer: unknown = (transport.producer as (args: unknown) => unknown)({
      binding,
      ctx: async () => args.ctx(),
      env: args.env,
      jobs: args.jobs as JobsDeclaration<Ctx, Payloads>,
    });
  if (
    !isRecord(producer) ||
    typeof producer.enqueue !== "function" ||
    !isRecord(producer.delayPolicy)
  ) {
    throw new TypeError(
      `defineJobs queue.${args.runtime} transport "custom" producer must return a job queue with enqueue and delayPolicy`,
    );
  }
  return runtimeOf(producer as unknown as JobQueue<Payloads>);
}

export function attachJobQueueProducer<Ctx, Payloads extends Record<string, unknown>>(
  ctx: Ctx,
  queue: JobQueue<Payloads>,
): JobQueueCtx<Ctx, Payloads> {
  if (!isRecord(ctx)) {
    throw new TypeError(
      "createCtx must return an object ctx: the framework fills the ctx.jobQueue contract field from the defineJobs queue declaration",
    );
  }
  if (ctx.jobQueue !== undefined) {
    throw new Error(
      "createCtx returned a ctx that already declares jobQueue: the framework owns the job queue and fills ctx.jobQueue from the defineJobs queue declaration, so remove the jobQueue field from createCtx",
    );
  }
  Object.defineProperty(ctx, "jobQueue", {
    configurable: true,
    enumerable: true,
    value: queue,
    writable: true,
  });
  return ctx as JobQueueCtx<Ctx, Payloads>;
}

export function attachJobQueue<Ctx, Payloads extends Record<string, unknown>>(args: {
  ctx: Ctx;
  ctxForJobs(): Promise<Ctx>;
  env: unknown;
  jobs: AnyJobsDeclaration<Ctx> | null;
  runtime: "node" | "workers";
}): { ctx: Ctx; runtime: JobQueueRuntime<Payloads> | null } {
  if (args.jobs === null) {
    return { ctx: args.ctx, runtime: null };
  }
  const runtime = createJobQueueRuntime({
    ctx: async () => args.ctxForJobs(),
    env: args.env,
    jobs: args.jobs,
    runtime: args.runtime,
  });
  return { ctx: attachJobQueueProducer(args.ctx, runtime.queue), runtime };
}
