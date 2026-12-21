import { describe, expect, it } from "vite-plus/test";
import {
  cloudflareConfigSource,
  cloudflareWorkerDeclaration,
  wranglerJsoncSource,
} from "./build/entry-sources.ts";

describe("generated queue consumer config", () => {
  it("declares the jobs queue consumer and producer-only bindings in both config formats", () => {
    const declaration = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: 25,
          batchTimeoutMs: 5000,
          deadLetterQueue: null,
          maxConcurrency: 10,
        },
        deadLetterBinding: "JOBS_DLQ",
        deadLetterRetainMs: 604_800_000,
        maxAttempts: 5,
      },
      name: "app",
      queueBindings: ["OUTBOX"],
      schedules: ["0 9 * * 1"],
    });
    const source = cloudflareConfigSource(declaration);
    expect(source).toContain('import { bindings, defineConfig, triggers } from "cf/config";');
    expect(source).toContain('\t\t\tJOBS: bindings.queue({ name: "app-jobs" }),');
    expect(source).toContain('\t\t\tOUTBOX: bindings.queue({ name: "app-outbox" }),');
    expect(source).toContain('\t\t\tJOBS_DLQ: bindings.queue({ name: "app-jobs-dlq" }),');
    expect(source).toContain(
      "// Dead letter retention is declared as 604800000 ms; apply it to the queue with: wrangler queues update app-jobs-dlq --message-retention-period-secs 604800",
    );
    expect(source).toContain('\t\t\ttriggers.scheduled({ schedule: "0 9 * * 2" }),');
    expect(source).toContain(
      '\t\t\ttriggers.queue({ name: "app-jobs", maxRetries: 4, deadLetterQueue: "app-jobs-dlq", maxBatchSize: 25, maxBatchTimeout: 5, maxConcurrency: 10 }),',
    );
    expect(source).not.toContain('triggers.queue({ name: "app-outbox"');
    const parsed: unknown = JSON.parse(
      wranglerJsoncSource(declaration).slice(wranglerJsoncSource(declaration).indexOf("{")),
    );
    expect(parsed).toMatchObject({
      queues: {
        consumers: [
          {
            dead_letter_queue: "app-jobs-dlq",
            max_batch_size: 25,
            max_batch_timeout: 5,
            max_concurrency: 10,
            max_retries: 4,
            queue: "app-jobs",
          },
        ],
        producers: [
          { binding: "OUTBOX", queue: "app-outbox" },
          { binding: "JOBS", queue: "app-jobs" },
          { binding: "JOBS_DLQ", queue: "app-jobs-dlq" },
        ],
      },
      triggers: { crons: ["0 9 * * 2"] },
    });
    expect(() =>
      cloudflareWorkerDeclaration({
        jobsQueue: declaration.jobsQueue,
        name: "app",
        queueBindings: ["JOBS"],
      }),
    ).toThrow("declared twice");
    const producerOnly = cloudflareWorkerDeclaration({ name: "app", queueBindings: ["OUTBOX"] }),
      producerParsed: unknown = JSON.parse(
        wranglerJsoncSource(producerOnly).slice(wranglerJsoncSource(producerOnly).indexOf("{")),
      );
    expect(producerParsed).toMatchObject({
      queues: { producers: [{ binding: "OUTBOX", queue: "app-outbox" }] },
    });
    expect(wranglerJsoncSource(producerOnly)).not.toContain("consumers");
    expect(wranglerJsoncSource(declaration)).toContain(
      "// Dead letter retention is declared as 604800000 ms; apply it to the queue with: wrangler queues update app-jobs-dlq --message-retention-period-secs 604800",
    );
    for (const colliding of [
      { kvBindings: ["JOBS_DLQ"] },
      { d1Bindings: ["JOBS_DLQ"] },
      { r2Bindings: ["JOBS_DLQ"] },
      { queueBindings: ["JOBS_DLQ"] },
    ]) {
      expect(() =>
        cloudflareWorkerDeclaration({
          ...colliding,
          jobsQueue: declaration.jobsQueue,
          name: "app",
        }),
      ).toThrow("dead letter queue binding is declared twice");
    }
  });
});

describe("generated dead letter queue config", () => {
  it("omits the dead letter queue when the declaration disables it", () => {
    const declaration = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: false,
          maxConcurrency: null,
        },
        deadLetterBinding: null,
        deadLetterRetainMs: 345_600_000,
        maxAttempts: 1,
      },
      name: "app",
    });
    expect(cloudflareConfigSource(declaration)).toContain(
      '\t\t\ttriggers.queue({ name: "app-jobs", maxRetries: 0 }),',
    );
    expect(wranglerJsoncSource(declaration)).not.toContain("dead_letter_queue");
    expect(cloudflareConfigSource(declaration)).not.toContain("JOBS_DLQ");
    expect(cloudflareConfigSource(declaration)).not.toContain("Dead letter retention");
    const inconsistent = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: false,
          maxConcurrency: null,
        },
        deadLetterBinding: "JOBS_DLQ",
        deadLetterRetainMs: 345_600_000,
        maxAttempts: 1,
      },
      name: "app",
    });
    expect(cloudflareConfigSource(inconsistent)).not.toContain("JOBS_DLQ");
    expect(wranglerJsoncSource(inconsistent)).not.toContain("Dead letter retention");
    const named = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: "app-dead",
          maxConcurrency: null,
        },
        deadLetterBinding: "JOBS_DLQ",
        deadLetterRetainMs: 345_600_000,
        maxAttempts: 2,
      },
      name: "app",
    });
    expect(cloudflareConfigSource(named)).toContain('deadLetterQueue: "app-dead"');
    expect(cloudflareConfigSource(named)).toContain(
      '\t\t\tJOBS_DLQ: bindings.queue({ name: "app-dead" }),',
    );
    expect(wranglerJsoncSource(named)).toContain('"dead_letter_queue": "app-dead"');
    expect(wranglerJsoncSource(named)).toContain('"binding": "JOBS_DLQ"');
    expect(() =>
      cloudflareWorkerDeclaration({
        jobsQueue: {
          binding: "JOBS",
          consumer: {
            batchSize: null,
            batchTimeoutMs: null,
            deadLetterQueue: "app-jobs",
            maxConcurrency: null,
          },
          deadLetterBinding: "JOBS_DLQ",
          deadLetterRetainMs: 345_600_000,
          maxAttempts: 2,
        },
        name: "app",
      }),
    ).toThrow("is the jobs queue itself");
  });
});
