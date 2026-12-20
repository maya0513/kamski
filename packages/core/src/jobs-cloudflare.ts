import { assertCronExpression, cloudflareCronExpression } from "./cron.ts";
import { assertJobMessageSize, isJobPayloadError } from "./job-payload.ts";
import {
  CLOUDFLARE_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueResult,
  type JobQueue,
} from "./job-queue.ts";
import type { JobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export interface QueueBindingLike {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
}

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
): JobQueue<Payloads> {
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
  return {
    delayPolicy: CLOUDFLARE_JOB_DELAY_POLICY,
    enqueue: async (name, payload, enqueueOptions = {}): Promise<EnqueueResult> => {
      const jobName = name as string,
        prepared = jobs.preparePayload(jobName, payload),
        { delayMs, id } = resolveEnqueueOptions(enqueueOptions, CLOUDFLARE_JOB_DELAY_POLICY),
        envelope = { id, name: jobName, payload: prepared.payload };
      assertJobMessageSize(jobName, envelope);
      await binding.send(envelope, delayMs > 0 ? { delaySeconds: delayMs / 1000 } : undefined);
      return { effectiveDelayMs: delayMs, id };
    },
  };
}

function envelopeDefect<Ctx, Payloads extends Record<string, unknown>>(
  body: unknown,
  jobs: JobsDeclaration<Ctx, Payloads>,
): string | null {
  if (!isRecord(body)) {
    return "queue message body must be an object naming a declared job";
  }
  for (const key of Object.keys(body)) {
    if (!["id", "name", "payload"].includes(key)) {
      return `queue message has an unknown field "${key}": known fields are id, name, payload`;
    }
  }
  if (typeof body.name !== "string" || !jobs.has(body.name)) {
    return `queue message does not name a declared job: declared jobs are ${jobs.names.join(", ")}`;
  }
  if (body.id !== undefined && (typeof body.id !== "string" || body.id === "")) {
    return "queue message id must be a non-empty string";
  }
  return null;
}

export async function handleQueueBatch<Ctx, Payloads extends Record<string, unknown>>(args: {
  batch: QueueBatchLike;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx, Payloads>;
  onError?(error: unknown, body: unknown): void;
}): Promise<void> {
  const { batch, jobs } = args;
  await Promise.all(
    batch.messages.map(async (message) => {
      const { body } = message,
        defect = envelopeDefect(body, jobs);
      if (defect !== null) {
        args.onError?.(new TypeError(defect), body);
        message.ack();
        return;
      }
      const envelope = body as { id?: string; name: string; payload?: unknown };
      try {
        await jobs.run(await args.ctx(), envelope.name, envelope.payload as never, {
          attempt: message.attempts,
          id: envelope.id ?? crypto.randomUUID(),
        });
        message.ack();
      } catch (error) {
        if (isJobPayloadError(error)) {
          args.onError?.(error, body);
          message.ack();
        } else if (message.attempts >= jobs.maxAttempts(envelope.name)) {
          args.onError?.(error, body);
          message.ack();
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
    matching = jobs.schedules.filter(
      (schedule) => cloudflareCronExpression(schedule.cron) === normalized,
    );
  if (matching.length === 0) {
    throw new Error(
      `cron trigger ${JSON.stringify(normalized)} has no declared schedule: declare it in defineJobs schedules and cloudflare.crons`,
    );
  }
  const resolvedCtx = await args.ctx();
  await Promise.all(
    matching.map(async (schedule) => {
      await jobs.run(resolvedCtx, schedule.job, schedule.payload, { scheduledAt });
    }),
  );
}
