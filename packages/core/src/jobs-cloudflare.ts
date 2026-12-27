import { assertCronExpression, cloudflareCronExpressions, cronTriggerFires } from "./cron.ts";
import {
  assertDedupeStoreDeclared,
  claimJobEnqueue,
  dedupeStoreKeyFor,
  settleJobDedupe,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import { fireScheduledOccurrence } from "./job-occurrence.ts";
import type { JobDedupeStore } from "./job-dedupe.ts";
import { assertJobMessageSize, isJobPayloadError } from "./job-payload.ts";
import {
  assertJobProducer,
  CLOUDFLARE_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueResult,
  type JobProducer,
  type OccurrenceEnqueueRequest,
  type OccurrenceEnqueueResult,
  type QueueBindingLike,
} from "./job-queue.ts";
import { jobQueueBindingOf } from "./job-transport.ts";
import type { JobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export type { QueueBindingLike } from "./job-queue.ts";

export interface QueueMessageLike {
  attempts: number;
  body: unknown;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchLike {
  messages: readonly QueueMessageLike[];
  queue: string;
}

export function createQueueProducer<Ctx, Payloads extends Record<string, unknown>>(
  binding: QueueBindingLike,
  jobs: JobsDeclaration<Ctx, Payloads>,
): JobProducer<Payloads> {
  if (!isRecord(binding) || typeof binding.send !== "function") {
    throw new TypeError(
      "createQueueProducer binding must be a Cloudflare queue binding with send()",
    );
  }
  if (!isRecord(jobs) || typeof jobs.preparePayload !== "function") {
    throw new TypeError(
      "createQueueProducer requires the jobs declaration: createQueueProducer(binding, jobs), so undeclared jobs and invalid payloads are rejected before sending",
    );
  }
  const store = assertDedupeStoreDeclared(jobs, "a Cloudflare queue producer");
  const send = async (args: {
    delayMs: number;
    envelope: Record<string, unknown>;
    id: string;
    idempotencyKey: string | null;
    name: string;
    prepared: ReturnType<JobsDeclaration<Ctx, Payloads>["preparePayload"]>;
  }): Promise<EnqueueResult> => {
    assertJobMessageSize(args.name, args.envelope);
    const claim = await claimJobEnqueue(jobs, store as JobDedupeStore, {
      id: args.id,
      idempotencyKey: args.idempotencyKey,
      name: args.name,
      now: Date.now(),
      prepared: args.prepared,
    });
    if (claim.kind === "duplicate") {
      return claim.result;
    }
    try {
      await binding.send(
        args.envelope,
        args.delayMs > 0 ? { delaySeconds: args.delayMs / 1000 } : undefined,
      );
    } catch (error) {
      if (claim.dedupeStoreKey !== null) {
        await (store as JobDedupeStore).release(claim.dedupeStoreKey, args.id).catch(() => {});
      }
      throw error;
    }
    return { effectiveDelayMs: args.delayMs, id: args.id, kind: "enqueued" };
  };
  const producer: JobProducer<Payloads> = {
    deadLetters: null,
    delayPolicy: CLOUDFLARE_JOB_DELAY_POLICY,
    drain: null,
    enqueue: async (name, payload, enqueueOptions = {}): Promise<EnqueueResult> => {
      const jobName = name as string,
        prepared = jobs.preparePayload(jobName, payload),
        { delayMs, id, idempotencyKey } = resolveEnqueueOptions(
          enqueueOptions,
          CLOUDFLARE_JOB_DELAY_POLICY,
        );
      return send({
        delayMs,
        envelope: {
          id,
          ...(idempotencyKey === null ? {} : { idempotencyKey }),
          name: jobName,
          payload: prepared.payload,
        },
        id,
        idempotencyKey,
        name: jobName,
        prepared,
      });
    },
    enqueueOccurrence: async (
      request: OccurrenceEnqueueRequest,
    ): Promise<OccurrenceEnqueueResult> => {
      const prepared = jobs.preparePayload(request.name, request.payload),
        { id, idempotencyKey } = resolveEnqueueOptions(
          {
            id: request.occurrenceId,
            ...(request.idempotencyKey === null ? {} : { idempotencyKey: request.idempotencyKey }),
          },
          CLOUDFLARE_JOB_DELAY_POLICY,
        ),
        result = await send({
          delayMs: 0,
          envelope: {
            id,
            ...(idempotencyKey === null ? {} : { idempotencyKey }),
            name: request.name,
            occurrence: {
              scheduleId: request.scheduleId,
              scheduledTime: request.scheduledTime,
            },
            payload: prepared.payload,
          },
          id,
          idempotencyKey,
          name: request.name,
          prepared,
        });
      return result.kind === "duplicate"
        ? { id: request.occurrenceId, kind: "duplicate" }
        : { id: request.occurrenceId, kind: "enqueued" };
    },
    pendingCount: null,
  };
  return assertJobProducer<Payloads>(producer, "createQueueProducer return value");
}

function occurrenceDefect(occurrence: unknown): string | null {
  if (occurrence === undefined) {
    return null;
  }
  if (
    !isRecord(occurrence) ||
    Object.keys(occurrence).some((key) => key !== "scheduleId" && key !== "scheduledTime") ||
    typeof occurrence.scheduleId !== "string" ||
    occurrence.scheduleId === "" ||
    typeof occurrence.scheduledTime !== "number" ||
    !Number.isInteger(occurrence.scheduledTime) ||
    occurrence.scheduledTime < 0
  ) {
    return "queue message occurrence must declare scheduleId and scheduledTime";
  }
  return null;
}

function envelopeDefect<Ctx, Payloads extends Record<string, unknown>>(
  body: unknown,
  jobs: JobsDeclaration<Ctx, Payloads>,
): string | null {
  if (!isRecord(body)) {
    return "queue message body must be an object naming a declared job";
  }
  for (const key of Object.keys(body)) {
    if (!["id", "idempotencyKey", "name", "occurrence", "payload"].includes(key)) {
      return `queue message has an unknown field "${key}": known fields are id, idempotencyKey, name, occurrence, payload`;
    }
  }
  if (typeof body.name !== "string" || !jobs.has(body.name)) {
    return `queue message does not name a declared job: declared jobs are ${jobs.names.join(", ")}`;
  }
  if (body.id !== undefined && (typeof body.id !== "string" || body.id === "")) {
    return "queue message id must be a non-empty string";
  }
  if (
    body.idempotencyKey !== undefined &&
    (typeof body.idempotencyKey !== "string" ||
      body.idempotencyKey === "" ||
      body.idempotencyKey.length > 512)
  ) {
    return "queue message idempotencyKey must be a non-empty string of at most 512 characters";
  }
  const occurrenceProblem = occurrenceDefect(body.occurrence);
  if (occurrenceProblem !== null) {
    return occurrenceProblem;
  }
  const policy = jobs.idempotency(body.name);
  if (policy !== null && body.idempotencyKey === undefined) {
    return `queue message for job "${body.name}" must carry idempotencyKey: the job declares idempotency and a message without the key would bypass deduplication`;
  }
  if (policy === null && body.idempotencyKey !== undefined) {
    return `queue message for job "${body.name}" carries idempotencyKey but the job does not declare idempotency`;
  }
  return null;
}

export async function handleQueueBatch<Ctx, Payloads extends Record<string, unknown>>(args: {
  batch: QueueBatchLike;
  ctx(): Ctx | Promise<Ctx>;
  deadLetter?: QueueBindingLike | null;
  jobs: JobsDeclaration<Ctx, Payloads>;
  onError?(error: unknown, body: unknown): void;
}): Promise<void> {
  const { batch, jobs } = args,
    store = assertDedupeStoreDeclared(jobs, "a Cloudflare queue consumer"),
    queueBinding = jobQueueBindingOf(jobs.queue),
    deadLetterEnabled = queueBinding !== null && queueBinding.deadLetterBinding !== null,
    deadLetter =
      isRecord(args.deadLetter) && typeof args.deadLetter.send === "function"
        ? args.deadLetter
        : null,
    preserveDeadLetter = async (body: unknown): Promise<boolean> => {
      if (deadLetter !== null) {
        try {
          await deadLetter.send(body);
          return true;
        } catch (error) {
          args.onError?.(error, body);
          return false;
        }
      }
      return !deadLetterEnabled;
    };
  await Promise.all(
    batch.messages.map(async (message) => {
      const { body } = message,
        defect = envelopeDefect(body, jobs);
      if (defect !== null) {
        args.onError?.(new TypeError(defect), body);
        if (await preserveDeadLetter(body)) {
          message.ack();
        } else {
          message.retry();
        }
        return;
      }
      const envelope = body as {
          id?: string;
          idempotencyKey?: string;
          name: string;
          occurrence?: { scheduleId: string; scheduledTime: number };
          payload?: unknown;
        },
        id = envelope.id ?? crypto.randomUUID(),
        idempotencyKey = envelope.idempotencyKey ?? null,
        dedupeStoreKey = dedupeStoreKeyFor(jobs, envelope.name, idempotencyKey),
        settle = async (outcome: "completed" | "dead"): Promise<void> => {
          try {
            await settleJobDedupe({
              dedupeStoreKey,
              id,
              jobs,
              name: envelope.name,
              outcome,
              store: store as JobDedupeStore,
            });
            if (envelope.occurrence !== undefined) {
              await settleScheduledOccurrence({
                jobName: envelope.name,
                jobs,
                occurrenceId: id,
                outcome,
                scheduleId: envelope.occurrence.scheduleId,
              });
            }
          } catch (error) {
            args.onError?.(error, body);
          }
        };
      const failDead = async (error: unknown): Promise<void> => {
        args.onError?.(error, body);
        if (await preserveDeadLetter(body)) {
          await settle("dead");
          message.ack();
        } else {
          message.retry();
        }
      };
      if (message.attempts > jobs.maxAttempts(envelope.name)) {
        await failDead(
          new Error(
            `queue message for job "${envelope.name}" arrived on attempt ${message.attempts}, beyond the declared maxAttempts ${jobs.maxAttempts(envelope.name)}: the handler was not run again and the message body was preserved as a dead letter`,
          ),
        );
        return;
      }
      try {
        await jobs.run(await args.ctx(), envelope.name, envelope.payload as never, {
          attempt: message.attempts,
          id,
          idempotencyKey,
          scheduleId: envelope.occurrence?.scheduleId ?? null,
          scheduledAt:
            envelope.occurrence === undefined ? null : new Date(envelope.occurrence.scheduledTime),
        });
        await settle("completed");
        message.ack();
      } catch (error) {
        if (isJobPayloadError(error) || message.attempts >= jobs.maxAttempts(envelope.name)) {
          await failDead(error);
        } else {
          const delayMs = Math.min(
            jobs.retryDelayMs(envelope.name) * 2 ** (message.attempts - 1),
            CLOUDFLARE_JOB_DELAY_POLICY.maxDelayMs,
          );
          message.retry({ delaySeconds: Math.max(1, Math.ceil(delayMs / 1000)) });
        }
      }
    }),
  );
}

export async function handleScheduled<Ctx, Payloads extends Record<string, unknown>>(args: {
  cron: string;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx, Payloads>;
  scheduledAt?: Date;
}): Promise<void> {
  const { jobs } = args,
    scheduledAt = args.scheduledAt ?? new Date(),
    normalized = assertCronExpression(args.cron),
    matching = jobs.schedules.filter((schedule) =>
      cloudflareCronExpressions(schedule.cron).includes(normalized),
    );
  if (matching.length === 0) {
    throw new Error(
      `cron trigger ${JSON.stringify(normalized)} has no declared schedule: declare it once in defineJobs({ schedules: [{ cron, job, payload, timeZone: "UTC" }] }) and rebuild so the generated Cloudflare cron triggers match the schedules`,
    );
  }
  const firing = matching.filter((schedule) =>
    cronTriggerFires(schedule.cron, normalized, scheduledAt),
  );
  if (firing.length === 0) {
    return;
  }
  const resolvedCtx = await args.ctx();
  await Promise.all(
    firing.map(async (schedule) => {
      await fireScheduledOccurrence({
        ctx: resolvedCtx,
        jobs,
        schedule,
        scheduledAt,
      });
    }),
  );
}
