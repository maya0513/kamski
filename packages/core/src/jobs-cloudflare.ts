import type { QueueBindingLike } from "./bindings.ts";
import {
  assertDedupeStoreDeclared,
  claimScheduledOccurrence,
  releaseScheduledClaims,
} from "./job-claim.ts";
import { dedupeFingerprint, dedupeStoreKey } from "./job-dedupe.ts";
import { assertJobMessageSize } from "./job-payload.ts";
import {
  assertIdempotencyKeyPresence,
  enqueueTraceOf,
  CLOUDFLARE_JOB_DELAY_POLICY,
  duplicateEnqueueResult,
  effectiveDelayMs,
  resolveEnqueueOptions,
  type EnqueueOptions,
  type EnqueueResult,
  type JobProducer,
  type OccurrenceEnqueueRequest,
  type OccurrenceEnqueueResult,
} from "./job-queue.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";

export interface QueueMessageLike {
  ack(): void;
  attempts: number;
  body: unknown;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchLike {
  messages: QueueMessageLike[];
  queue: string;
}

interface Envelope {
  id: string;
  idempotencyKey?: string;
  name: string;
  occurrence?: { scheduleId: string; scheduledTime: number };
  payload: unknown;
  traceparent?: string;
}

type EnqueueWithClaim = (args: {
  delayMs: number;
  envelope: Envelope;
  fingerprint: string;
}) => Promise<EnqueueResult>;

async function occurrenceEnqueue(
  declaration: AnyJobsDeclaration,
  enqueueWithClaim: EnqueueWithClaim,
  request: OccurrenceEnqueueRequest,
): Promise<OccurrenceEnqueueResult> {
  const prepared = declaration.preparePayload(request.job, request.payload);
  const envelope: Envelope = {
    id: request.occurrenceId,
    ...(request.idempotencyKey === null ? {} : { idempotencyKey: request.idempotencyKey }),
    name: request.job,
    occurrence: {
      scheduleId: request.schedule.id,
      scheduledTime: request.scheduledAt.getTime(),
    },
    payload: prepared.payload,
    ...(request.traceparent === undefined ? {} : { traceparent: request.traceparent }),
  };
  if (declaration.dedupeStore === null) {
    await enqueueWithClaim({
      delayMs: 0,
      envelope,
      fingerprint: prepared.canonical,
    });
    return { kind: "enqueued" };
  }
  const claim = await claimScheduledOccurrence({
    dedupeOccurrence: true,
    jobName: request.job,
    jobs: declaration,
    occurrenceId: request.occurrenceId,
    overlap: request.schedule.overlap,
    scheduleId: request.schedule.id,
  });
  if (claim.kind !== "claimed") {
    return { kind: claim.kind };
  }
  try {
    const sent = await enqueueWithClaim({
      delayMs: 0,
      envelope,
      fingerprint: prepared.canonical,
    });
    if (sent.kind === "duplicate") {
      await releaseScheduledClaims(declaration, {
        activeKey: claim.activeKey,
        occurrenceId: request.occurrenceId,
        occurrenceKey: null,
      }).catch(() => {});
      return { kind: "duplicate" };
    }
  } catch (error) {
    await releaseScheduledClaims(declaration, {
      ...claim,
      occurrenceId: request.occurrenceId,
    }).catch(() => {});
    throw error;
  }
  return { kind: "enqueued" };
}

export function createQueueProducer<Payloads extends Record<string, unknown>>(
  binding: QueueBindingLike,
  jobs: AnyJobsDeclaration,
): JobProducer<Payloads> {
  const bindingCandidate: unknown = binding;
  if (
    typeof bindingCandidate !== "object" ||
    bindingCandidate === null ||
    typeof Reflect.get(bindingCandidate, "send") !== "function"
  ) {
    throw new TypeError(
      "createQueueProducer requires a queue binding declaring send(body, options)",
    );
  }
  const jobsCandidate: unknown = jobs;
  if (jobsCandidate === undefined || jobsCandidate === null) {
    throw new TypeError("createQueueProducer requires the jobs declaration from defineJobs");
  }
  const declaration = assertJobsDeclaration(jobs, "createQueueProducer jobs");
  assertDedupeStoreDeclared(declaration, "the Cloudflare queue transport");

  const sendEnvelope = async (envelope: Envelope, delayMs: number): Promise<void> => {
    assertJobMessageSize(envelope.name, envelope);
    const seconds = Math.ceil(delayMs / 1000);
    await binding.send(envelope, seconds > 0 ? { delaySeconds: seconds } : undefined);
  };

  const enqueueWithClaim = async (args: {
    delayMs: number;
    envelope: Envelope;
    fingerprint: string;
  }): Promise<EnqueueResult> => {
    const { envelope } = args;
    const policy = declaration.idempotency(envelope.name);
    const effective = effectiveDelayMs(args.delayMs, CLOUDFLARE_JOB_DELAY_POLICY);
    if (policy === null || envelope.idempotencyKey === undefined) {
      await sendEnvelope(envelope, args.delayMs);
      return { effectiveDelayMs: effective, id: envelope.id, kind: "enqueued" };
    }
    const store = declaration.dedupeStore as NonNullable<typeof declaration.dedupeStore>;
    const storeKey = dedupeStoreKey(policy, envelope.name, envelope.idempotencyKey);
    const fingerprint = dedupeFingerprint(policy, envelope.name, args.fingerprint);
    const now = Date.now();
    const claimed = await store.claim(
      storeKey,
      { expiresAt: now + policy.retainPendingMs, fingerprint, id: envelope.id },
      now,
    );
    if (claimed.kind === "duplicate") {
      return duplicateEnqueueResult(
        envelope.name,
        policy,
        claimed.record,
        fingerprint,
        envelope.idempotencyKey,
      );
    }
    try {
      await sendEnvelope(envelope, args.delayMs);
    } catch (error) {
      await store.release(storeKey, envelope.id).catch(() => {});
      throw error;
    }
    return { effectiveDelayMs: effective, id: envelope.id, kind: "enqueued" };
  };

  return {
    deadLetters: null,
    delayPolicy: CLOUDFLARE_JOB_DELAY_POLICY,
    drain: null,
    enqueue: async (
      name: string,
      payload: unknown,
      options?: EnqueueOptions,
    ): Promise<EnqueueResult> => {
      if (!declaration.has(name)) {
        throw new Error(`unknown job "${name}": declared jobs are ${declaration.names.join(", ")}`);
      }
      const resolved = resolveEnqueueOptions(name, options, CLOUDFLARE_JOB_DELAY_POLICY);
      assertIdempotencyKeyPresence(
        name,
        declaration.idempotency(name),
        resolved.idempotencyKey ?? null,
      );
      const prepared = declaration.preparePayload(name, payload);
      return enqueueWithClaim({
        delayMs: resolved.delayMs,
        envelope: {
          id: resolved.id ?? crypto.randomUUID(),
          ...(resolved.idempotencyKey === undefined
            ? {}
            : { idempotencyKey: resolved.idempotencyKey }),
          name,
          payload: prepared.payload,
          ...(enqueueTraceOf(options).traceparent === undefined
            ? {}
            : { traceparent: enqueueTraceOf(options).traceparent as string }),
        },
        fingerprint: prepared.canonical,
      });
    },
    enqueueOccurrence: (request) => occurrenceEnqueue(declaration, enqueueWithClaim, request),
    pendingCount: null,
  };
}

export { handleQueueBatch } from "./jobs-consumer.ts";
export { handleScheduled } from "./job-occurrence.ts";
