import { assertKnownKeys } from "./assert.ts";
import {
  enqueueTraceOf,
  MEMORY_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueOptions,
  type EnqueueResult,
  type JobProducer,
  type OccurrenceEnqueueRequest,
  type OccurrenceEnqueueResult,
} from "./job-queue.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { assertDeadLetterRetainMs } from "./job-transport.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";
import { enqueueJob, enqueueOccurrence } from "./jobs-memory-enqueue.ts";
import { pruneLetters, type MemoryState } from "./jobs-memory-state.ts";

export interface MemoryJobQueueOptions<Ctx, Payloads extends Record<string, unknown>> {
  concurrency?: number | undefined;
  ctx(): Promise<Ctx> | Ctx;
  deadLetterRetainMs?: number | undefined;
  jobs: AnyJobsDeclaration;
  maxPending?: number | undefined;
  onError?: ((error: unknown, job: { name: string }) => void) | undefined;
  payloads?: Payloads;
}
export type MemoryJobQueue<Payloads extends Record<string, unknown> = Record<string, unknown>> =
  JobProducer<Payloads> & {
    deadLetters(): DeadLetter[];
    drain(): Promise<void>;
    enqueueOccurrence(request: OccurrenceEnqueueRequest): Promise<OccurrenceEnqueueResult>;
    pendingCount(): number;
  };
function resolveBounds<Ctx, Payloads extends Record<string, unknown>>(
  options: MemoryJobQueueOptions<Ctx, Payloads>,
  jobs: AnyJobsDeclaration,
): { concurrency: number; deadLetterRetainMs: number; maxPending: number } {
  const nodeMemory = jobs.queue.node.transport === "memory" ? jobs.queue.node : null;
  const workersMemory = jobs.queue.workers.transport === "memory" ? jobs.queue.workers : null;
  const concurrency = options.concurrency ?? nodeMemory?.concurrency ?? 1;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 100) {
    throw new Error("createMemoryJobQueue concurrency must be an integer from 1 to 100");
  }
  const maxPending = options.maxPending ?? nodeMemory?.maxPending ?? 10_000;
  if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 1_000_000) {
    throw new Error("createMemoryJobQueue maxPending must be an integer from 1 to 1000000");
  }
  const deadLetterRetainMs = assertDeadLetterRetainMs(
    options.deadLetterRetainMs ??
      nodeMemory?.deadLetterRetainMs ??
      workersMemory?.deadLetterRetainMs,
  );
  return { concurrency, deadLetterRetainMs, maxPending };
}

function resolveState<Ctx, Payloads extends Record<string, unknown>>(
  options: MemoryJobQueueOptions<Ctx, Payloads>,
): MemoryState<Ctx> {
  const candidate: unknown = options;
  if (typeof candidate !== "object" || candidate === null) {
    throw new TypeError("createMemoryJobQueue options must be an object");
  }
  assertKnownKeys({
    allowed: ["concurrency", "ctx", "deadLetterRetainMs", "jobs", "maxPending", "onError"],
    value: options,
    where: "createMemoryJobQueue options",
  });
  const jobs = assertJobsDeclaration(options.jobs, "createMemoryJobQueue jobs");
  if (typeof options.ctx !== "function") {
    throw new TypeError("createMemoryJobQueue ctx must be a function returning the ctx");
  }
  const bounds = resolveBounds(options, jobs);
  return {
    concurrency: bounds.concurrency,
    ctx: () => options.ctx(),
    deadLetterRetainMs: bounds.deadLetterRetainMs,
    dedupe: new Map(),
    drainWaiters: [],
    jobs,
    letters: [],
    maxPending: bounds.maxPending,
    occurrenceOwner: {},
    onError: options.onError ?? jobs.onError,
    pending: [],
    running: 0,
    wakeTimer: null,
  };
}

export function createMemoryJobQueue<Ctx, Payloads extends Record<string, unknown>>(
  options: MemoryJobQueueOptions<Ctx, Payloads>,
): MemoryJobQueue<Payloads> {
  const state = resolveState(options);
  const { jobs } = state;
  return {
    deadLetters: (): DeadLetter[] => {
      pruneLetters(state);
      const letters: DeadLetter[] = [];
      for (const entry of state.letters) {
        letters.push({ ...entry.letter });
      }
      return letters;
    },
    delayPolicy: MEMORY_JOB_DELAY_POLICY,
    drain: (): Promise<void> =>
      state.pending.length === 0 && state.running === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            state.drainWaiters.push(resolve);
          }),
    enqueue: async (
      name: string,
      payload: unknown,
      enqueueOptions?: EnqueueOptions,
    ): Promise<EnqueueResult> => {
      if (!jobs.has(name)) {
        throw new Error(`unknown job "${name}": declared jobs are ${jobs.names.join(", ")}`);
      }
      const resolved = resolveEnqueueOptions(name, enqueueOptions, MEMORY_JOB_DELAY_POLICY);
      return enqueueJob(state, {
        delayMs: resolved.delayMs,
        id: resolved.id ?? crypto.randomUUID(),
        idempotencyKey: resolved.idempotencyKey ?? null,
        name,
        payload,
        registerAfter: enqueueTraceOf(enqueueOptions).registerAfter,
        traceparent: enqueueTraceOf(enqueueOptions).traceparent,
        scheduleId: null,
        scheduledTime: null,
      });
    },
    enqueueOccurrence: (request: OccurrenceEnqueueRequest): Promise<OccurrenceEnqueueResult> =>
      enqueueOccurrence(state, request),
    pendingCount: (): number => state.pending.length,
  };
}
