import { assertCronExpression, cloudflareCronExpression } from "./cron.ts";
import { assertEnqueueOptions, type JobQueue, type JobsDeclaration } from "./jobs.ts";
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

export function createQueueProducer(binding: QueueBindingLike): JobQueue {
  return {
    enqueue: async (name, payload, enqueueOptions = {}): Promise<{ id: string }> => {
      const { delayMs, id } = assertEnqueueOptions(enqueueOptions),
        delaySeconds = Math.ceil(delayMs / 1000);
      if (delaySeconds > 43_200) {
        throw new Error("enqueue delayMs must not exceed 12 hours on a Cloudflare queue");
      }
      await binding.send(
        { id, name, payload: payload ?? null },
        delaySeconds > 0 ? { delaySeconds } : undefined,
      );
      return { id };
    },
  };
}

export async function handleQueueBatch<Ctx>(args: {
  batch: QueueBatchLike;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx>;
  onError?(error: unknown, body: unknown): void;
}): Promise<void> {
  const { batch, jobs } = args;
  await Promise.all(
    batch.messages.map(async (message) => {
      const { body } = message;
      if (
        !isRecord(body) ||
        typeof body.name !== "string" ||
        !jobs.has(body.name) ||
        (body.id !== undefined && typeof body.id !== "string")
      ) {
        args.onError?.(
          new TypeError(
            `queue message does not name a declared job: declared jobs are ${jobs.names.join(", ")}`,
          ),
          body,
        );
        message.ack();
        return;
      }
      try {
        await jobs.run(await args.ctx(), body.name, body.payload, {
          attempt: message.attempts,
          id: body.id ?? crypto.randomUUID(),
        });
        message.ack();
      } catch (error) {
        if (message.attempts >= jobs.maxAttempts(body.name)) {
          args.onError?.(error, body);
          message.ack();
        } else {
          const delayMs = jobs.retryDelayMs(body.name) * 2 ** (message.attempts - 1);
          message.retry({ delaySeconds: Math.max(1, Math.ceil(delayMs / 1000)) });
        }
      }
    }),
  );
}

export async function handleScheduled<Ctx>(args: {
  cron: string;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx>;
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
