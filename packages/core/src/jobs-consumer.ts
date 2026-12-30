import type { QueueBindingLike } from "./bindings.ts";
import {
  assertDedupeStoreDeclared,
  settleJobDedupe,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import { dedupeStoreKey } from "./job-dedupe.ts";
import type { QueueBatchLike, QueueMessageLike } from "./jobs-cloudflare.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";
import type { AfterRegistration } from "./request-scope.ts";

interface ParsedEnvelope {
  id: string;
  idempotencyKey: string | null;
  name: string;
  occurrence: { scheduleId: string; scheduledTime: number } | null;
  payload: unknown;
  traceparent: string | null;
}

function parseIdempotencyKey(
  jobs: AnyJobsDeclaration,
  body: Record<string, unknown>,
): string | null {
  const name = body.name as string;
  const policy = jobs.idempotency(name);
  if (policy !== null && body.idempotencyKey === undefined) {
    throw new TypeError(
      `queue message for job "${name}" must carry idempotencyKey, because the job declares idempotency`,
    );
  }
  if (policy === null && body.idempotencyKey !== undefined) {
    throw new TypeError(
      `queue message for job "${name}" carries idempotencyKey, but the job does not declare idempotency`,
    );
  }
  if (body.idempotencyKey === undefined) {
    return null;
  }
  if (
    typeof body.idempotencyKey !== "string" ||
    body.idempotencyKey === "" ||
    body.idempotencyKey.length > 512
  ) {
    throw new TypeError(
      "queue message idempotencyKey must be a non-empty string of at most 512 characters",
    );
  }
  return body.idempotencyKey;
}

function parseOccurrence(body: Record<string, unknown>): ParsedEnvelope["occurrence"] {
  if (body.occurrence === undefined) {
    return null;
  }
  const declared = body.occurrence;
  if (
    !isRecord(declared) ||
    Object.keys(declared).length !== 2 ||
    typeof declared.scheduleId !== "string" ||
    declared.scheduleId === "" ||
    typeof declared.scheduledTime !== "number" ||
    !Number.isFinite(declared.scheduledTime) ||
    declared.scheduledTime < 0
  ) {
    throw new TypeError(
      "queue message occurrence must declare scheduleId and a non-negative scheduledTime",
    );
  }
  return {
    scheduleId: declared.scheduleId,
    scheduledTime: declared.scheduledTime,
  };
}

function parseEnvelope(jobs: AnyJobsDeclaration, body: unknown): ParsedEnvelope {
  if (!isRecord(body)) {
    throw new TypeError("queue message must be an object envelope declaring name and payload");
  }
  for (const key of Object.keys(body)) {
    if (!["id", "idempotencyKey", "name", "occurrence", "payload", "traceparent"].includes(key)) {
      throw new TypeError(`queue message has an unknown field "${key}"`);
    }
  }
  if (typeof body.name !== "string" || !jobs.has(body.name)) {
    throw new TypeError(
      `queue message does not name a declared job: declared jobs are ${jobs.names.join(", ")}`,
    );
  }
  if (body.id !== undefined && (typeof body.id !== "string" || body.id === "")) {
    throw new TypeError("queue message id must be a non-empty string");
  }
  const idempotencyKey = parseIdempotencyKey(jobs, body);
  const occurrence = parseOccurrence(body);
  if (body.traceparent !== undefined && typeof body.traceparent !== "string") {
    throw new TypeError("queue message traceparent must be a string");
  }
  return {
    id: body.id ?? crypto.randomUUID(),
    idempotencyKey,
    name: body.name,
    occurrence,
    payload: body.payload === undefined ? null : body.payload,
    traceparent: typeof body.traceparent === "string" ? body.traceparent : null,
  };
}

function parseOrError(
  jobs: AnyJobsDeclaration,
  body: unknown,
): { envelope: ParsedEnvelope | null; error: unknown } {
  let envelope: ParsedEnvelope | null = null;
  try {
    envelope = parseEnvelope(jobs, body);
    jobs.preparePayload(envelope.name, envelope.payload);
    return { envelope, error: null };
  } catch (error) {
    return { envelope, error };
  }
}

async function processAll(
  messages: readonly QueueMessageLike[],
  processMessage: (message: QueueMessageLike) => Promise<void>,
): Promise<void> {
  const [message, ...rest] = messages;
  if (message === undefined) {
    return;
  }
  await processMessage(message);
  await processAll(rest, processMessage);
}

export async function handleQueueBatch<Ctx>(args: {
  batch: QueueBatchLike;
  ctx(): Promise<Ctx> | Ctx;
  deadLetter?: QueueBindingLike | null;
  jobs: AnyJobsDeclaration;
  onError?(error: unknown, body: unknown): void;
  registerAfter?: AfterRegistration | undefined;
}): Promise<void> {
  const jobs = assertJobsDeclaration(args.jobs, "handleQueueBatch jobs");
  assertDedupeStoreDeclared(jobs, "the Cloudflare queue transport");
  const { workers } = jobs.queue;
  const deadLetterDisabled =
    workers.transport !== "memory" && workers.consumer?.deadLetterQueue === false;
  const report = (error: unknown, body: unknown): boolean => {
    try {
      (args.onError ?? jobs.onError)?.(error, body);
      return true;
    } catch {
      return false;
    }
  };
  const preserveDead = async (message: QueueMessageLike, error: unknown): Promise<void> => {
    report(error, message.body);
    if (deadLetterDisabled) {
      message.ack();
      return;
    }
    const { deadLetter } = args;
    if (deadLetter === undefined || deadLetter === null || typeof deadLetter.send !== "function") {
      message.retry();
      return;
    }
    try {
      await deadLetter.send(message.body);
      message.ack();
    } catch (sendError) {
      report(sendError, message.body);
      message.retry();
    }
  };
  const settle = async (envelope: ParsedEnvelope, outcome: "completed" | "dead"): Promise<void> => {
    const policy = jobs.idempotency(envelope.name);
    if (policy !== null && envelope.idempotencyKey !== null) {
      await settleJobDedupe({
        dedupeStoreKey: dedupeStoreKey(policy, envelope.name, envelope.idempotencyKey),
        id: envelope.id,
        jobs,
        name: envelope.name,
        outcome,
        store: jobs.dedupeStore,
      });
    }
    if (envelope.occurrence !== null) {
      await settleScheduledOccurrence({
        jobName: envelope.name,
        jobs,
        occurrenceId: envelope.id,
        outcome,
        scheduleId: envelope.occurrence.scheduleId,
      });
    }
  };
  const settleQuietly = async (
    message: QueueMessageLike,
    envelope: ParsedEnvelope,
    outcome: "completed" | "dead",
  ): Promise<void> => {
    await settle(envelope, outcome).catch((settleError: unknown) => {
      report(settleError, message.body);
    });
  };
  const processMessage = async (message: QueueMessageLike): Promise<void> => {
    const parsed = parseOrError(jobs, message.body);
    if (parsed.envelope === null) {
      await preserveDead(message, parsed.error);
      return;
    }
    const { envelope } = parsed;
    if (parsed.error !== null) {
      await settleQuietly(message, envelope, "dead");
      await preserveDead(message, parsed.error);
      return;
    }
    const attempt = Math.max(1, message.attempts);
    if (attempt > jobs.maxAttempts(envelope.name)) {
      await settleQuietly(message, envelope, "dead");
      await preserveDead(
        message,
        new Error(
          `queue message for job "${envelope.name}" arrived at attempt ${attempt}, beyond the declared maxAttempts ${jobs.maxAttempts(envelope.name)}`,
        ),
      );
      return;
    }
    try {
      const ctx = await args.ctx();
      await jobs.run(ctx as never, envelope.name, envelope.payload, {
        attempt,
        id: envelope.id,
        idempotencyKey: envelope.idempotencyKey,
        registerAfter: args.registerAfter,
        traceparent: envelope.traceparent,
        scheduleId: envelope.occurrence?.scheduleId ?? null,
        scheduledAt:
          envelope.occurrence === null ? null : new Date(envelope.occurrence.scheduledTime),
      });
    } catch (error) {
      if (attempt < jobs.maxAttempts(envelope.name)) {
        const delayMs = jobs.retryDelayMs(envelope.name) * 2 ** (attempt - 1);
        message.retry({ delaySeconds: Math.ceil(delayMs / 1000) });
        return;
      }
      await settleQuietly(message, envelope, "dead");
      await preserveDead(message, error);
      return;
    }
    await settleQuietly(message, envelope, "completed");
    message.ack();
  };
  await processAll(args.batch.messages, processMessage);
}
