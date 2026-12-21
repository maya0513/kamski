import { cloudflareCronExpression, type ResolvedJobQueueConsumer } from "@kamski-js/core";
import { jobQueueBindingOf } from "@kamski-js/core/internal";

export interface CloudflareWorkerDeclaration {
  assets: {
    binding: string;
    directory: string;
    htmlHandling: string;
    runWorkerFirst: boolean | string[];
  };
  compatibilityDate: string;
  d1Bindings: string[];
  entrypoint: string;
  kvBindings: string[];
  r2Bindings: string[];
  queueBindings: string[];
  jobsQueue: JobsQueueDeclaration | null;
  crons: string[];
  name: string;
}

export interface JobsQueueDeclaration {
  binding: string;
  consumer: ResolvedJobQueueConsumer;
  deadLetterBinding: string | null;
  deadLetterRetainMs: number;
  maxAttempts: number;
}

export function jobsQueueDeclarationOf(
  jobs:
    | {
        maxAttempts(name: string): number;
        names: readonly string[];
        queue: Parameters<typeof jobQueueBindingOf>[0];
      }
    | null
    | undefined,
): JobsQueueDeclaration | null {
  if (jobs === null || jobs === undefined || jobs.names.length === 0) {
    return null;
  }
  const binding = jobQueueBindingOf(jobs.queue);
  if (binding === null) {
    return null;
  }
  return {
    binding: binding.binding,
    consumer: binding.consumer,
    deadLetterBinding: binding.deadLetterBinding,
    deadLetterRetainMs: binding.deadLetterRetainMs,
    maxAttempts: Math.max(...jobs.names.map((name) => jobs.maxAttempts(name))),
  };
}

export function cronSchedulesOf(
  jobs: { schedules: readonly { cron: string }[] } | null | undefined,
): string[] {
  return jobs?.schedules.map((schedule) => schedule.cron) ?? [];
}

interface CloudflareWorkerDeclarationArgs {
  name: string;
  kvBindings?: string[] | undefined;
  d1Bindings?: string[] | undefined;
  r2Bindings?: string[] | undefined;
  queueBindings?: string[] | undefined;
  jobsQueue?: JobsQueueDeclaration | null | undefined;
  schedules?: readonly string[] | undefined;
}

function assertJobsQueueDeclaration(
  args: CloudflareWorkerDeclarationArgs & { jobsQueue: JobsQueueDeclaration | null },
): void {
  const { jobsQueue } = args;
  if (jobsQueue === null) {
    return;
  }
  if (
    !Number.isInteger(jobsQueue.maxAttempts) ||
    jobsQueue.maxAttempts < 1 ||
    jobsQueue.maxAttempts > 100
  ) {
    throw new Error(
      `queue consumer max attempts must be an integer from 1 to 100: ${jobsQueue.maxAttempts}`,
    );
  }
  if ((args.queueBindings ?? []).includes(jobsQueue.binding)) {
    throw new Error(
      `the ${jobsQueue.binding} queue binding is declared twice: declare it once in defineJobs({ queue: { workers: { transport: "cloudflare", binding: "${jobsQueue.binding}" } } }) and remove it from cloudflare.queueBindings, which now declares producer-only bindings`,
    );
  }
  if (jobsQueue.deadLetterBinding !== null) {
    const colliding = [
      "ASSETS",
      ...(args.kvBindings ?? []),
      ...(args.d1Bindings ?? []),
      ...(args.r2Bindings ?? []),
      ...(args.queueBindings ?? []),
      jobsQueue.binding,
    ];
    if (colliding.includes(jobsQueue.deadLetterBinding)) {
      throw new Error(
        `the ${jobsQueue.deadLetterBinding} dead letter queue binding is declared twice: it is generated from the jobs queue binding ${jobsQueue.binding} so final failures can preserve their message body, and no other binding may use that name`,
      );
    }
  }
  if (
    jobsQueue.consumer.deadLetterQueue !== null &&
    jobsQueue.consumer.deadLetterQueue !== false &&
    jobsQueue.consumer.deadLetterQueue === queueNameFor(args.name, jobsQueue.binding)
  ) {
    throw new Error(
      `the dead letter queue ${JSON.stringify(jobsQueue.consumer.deadLetterQueue)} is the jobs queue itself: declare a different consumer deadLetterQueue, or false to keep no dead letter body on Cloudflare`,
    );
  }
}

export function cloudflareWorkerDeclaration(
  args: CloudflareWorkerDeclarationArgs,
): CloudflareWorkerDeclaration {
  const jobsQueue = args.jobsQueue ?? null;
  assertJobsQueueDeclaration({ ...args, jobsQueue });
  return {
    assets: {
      binding: "ASSETS",
      directory: "assets",
      htmlHandling: "none",
      runWorkerFirst: true,
    },
    compatibilityDate: "2025-01-01",
    d1Bindings: [...(args.d1Bindings ?? [])],
    entrypoint: "worker.ts",
    kvBindings: [...(args.kvBindings ?? [])],
    r2Bindings: [...(args.r2Bindings ?? [])],
    queueBindings: [...(args.queueBindings ?? [])],
    jobsQueue,
    crons: [...new Set((args.schedules ?? []).map((cron) => cloudflareCronExpression(cron)))],
    name: args.name,
  };
}

function queueNameFor(workerName: string, binding: string): string {
  return `${workerName}-${binding.toLowerCase().replaceAll("_", "-")}`;
}

function producerBindingsOf(
  declaration: CloudflareWorkerDeclaration,
): { binding: string; queue: string }[] {
  const { jobsQueue } = declaration,
    producers = declaration.queueBindings.map((binding) => ({
      binding,
      queue: queueNameFor(declaration.name, binding),
    }));
  if (jobsQueue === null) {
    return producers;
  }
  const queue = queueNameFor(declaration.name, jobsQueue.binding),
    deadLetterQueue = deadLetterQueueOf(declaration, queue);
  producers.push({ binding: jobsQueue.binding, queue });
  if (jobsQueue.deadLetterBinding !== null && deadLetterQueue !== null) {
    producers.push({ binding: jobsQueue.deadLetterBinding, queue: deadLetterQueue });
  }
  return producers;
}

function deadLetterRetentionComment(declaration: CloudflareWorkerDeclaration): string | null {
  const { jobsQueue } = declaration;
  if (jobsQueue === null) {
    return null;
  }
  if (jobsQueue.deadLetterBinding === null) {
    return null;
  }
  const deadLetterQueue = deadLetterQueueOf(
    declaration,
    queueNameFor(declaration.name, jobsQueue.binding),
  );
  if (deadLetterQueue === null) {
    return null;
  }
  return `// Dead letter retention is declared as ${jobsQueue.deadLetterRetainMs} ms; apply it to the queue with: wrangler queues update ${deadLetterQueue} --message-retention-period-secs ${jobsQueue.deadLetterRetainMs / 1000}`;
}

function deadLetterQueueOf(declaration: CloudflareWorkerDeclaration, queue: string): string | null {
  const declared = declaration.jobsQueue?.consumer.deadLetterQueue ?? null;
  if (declared === false) {
    return null;
  }
  return declared ?? `${queue}-dlq`;
}

function queueTriggerSource(
  declaration: CloudflareWorkerDeclaration,
  jobsQueue: JobsQueueDeclaration,
): string {
  const queue = queueNameFor(declaration.name, jobsQueue.binding),
    { consumer } = jobsQueue,
    deadLetterQueue = deadLetterQueueOf(declaration, queue),
    fields = [
      `name: ${JSON.stringify(queue)}`,
      `maxRetries: ${jobsQueue.maxAttempts - 1}`,
      ...(deadLetterQueue === null ? [] : [`deadLetterQueue: ${JSON.stringify(deadLetterQueue)}`]),
      ...(consumer.batchSize === null ? [] : [`maxBatchSize: ${consumer.batchSize}`]),
      ...(consumer.batchTimeoutMs === null
        ? []
        : [`maxBatchTimeout: ${consumer.batchTimeoutMs / 1000}`]),
      ...(consumer.maxConcurrency === null ? [] : [`maxConcurrency: ${consumer.maxConcurrency}`]),
    ];
  return `\t\t\ttriggers.queue({ ${fields.join(", ")} }),`;
}

export function cloudflareConfigSource(declaration: CloudflareWorkerDeclaration): string {
  const retentionComment = deadLetterRetentionComment(declaration);
  return [
    "// cf configuration generated by kamski build. Do not edit by hand.",
    ...(retentionComment === null ? [] : [retentionComment]),
    declaration.crons.length > 0 || declaration.jobsQueue !== null
      ? 'import { bindings, defineConfig, triggers } from "cf/config";'
      : 'import { bindings, defineConfig } from "cf/config";',
    "",
    "export default defineConfig({",
    "\tworker: {",
    `\t\tname: ${JSON.stringify(declaration.name)},`,
    `\t\tcompatibilityDate: ${JSON.stringify(declaration.compatibilityDate)},`,
    `\t\tentrypoint: ${JSON.stringify(declaration.entrypoint)},`,
    "\t\tassets: {",
    `\t\t\thtmlHandling: ${JSON.stringify(declaration.assets.htmlHandling)},`,
    `\t\t\trunWorkerFirst: ${JSON.stringify(declaration.assets.runWorkerFirst)},`,
    "\t\t},",
    "\t\tenv: {",
    `\t\t\t${declaration.assets.binding}: bindings.assets(),`,
    ...declaration.kvBindings.map((name) => `\t\t\t${name}: bindings.kv(),`),
    ...declaration.d1Bindings.map((name) => `\t\t\t${name}: bindings.d1(),`),
    ...declaration.r2Bindings.map((name) => `\t\t\t${name}: bindings.r2(),`),
    ...producerBindingsOf(declaration).map(
      (producer) =>
        `\t\t\t${producer.binding}: bindings.queue({ name: ${JSON.stringify(producer.queue)} }),`,
    ),
    "\t\t},",
    ...(declaration.crons.length === 0 && declaration.jobsQueue === null
      ? []
      : [
          "\t\ttriggers: [",
          ...declaration.crons.map(
            (cron) => `\t\t\ttriggers.scheduled({ schedule: ${JSON.stringify(cron)} }),`,
          ),
          ...(declaration.jobsQueue === null
            ? []
            : [queueTriggerSource(declaration, declaration.jobsQueue)]),
          "\t\t],",
        ]),
    "\t},",
    "});",
    "",
  ].join("\n");
}

export function wranglerConfigSource(declaration: CloudflareWorkerDeclaration): string {
  return [
    "// Wrangler configuration generated by kamski build. Do not edit by hand.",
    'import { defineWranglerConfig } from "wrangler/experimental-config";',
    "",
    "export default defineWranglerConfig({",
    `\tassetsDirectory: ${JSON.stringify(declaration.assets.directory)},`,
    "});",
    "",
  ].join("\n");
}

const WRANGLER_HTML_HANDLING = new Set([
  "auto-trailing-slash",
  "drop-trailing-slash",
  "force-trailing-slash",
  "none",
]);

function isInsideProjectPath(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.split("/").includes("..");
}

function assertWranglerRepresentable(declaration: CloudflareWorkerDeclaration): void {
  const problems: string[] = [];
  if (
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(declaration.name) ||
    declaration.name.length > 63
  ) {
    problems.push(
      `worker name ${JSON.stringify(declaration.name)} is outside the wrangler name shape (lowercase letters, digits, and internal hyphens, at most 63 characters)`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(declaration.compatibilityDate)) {
    problems.push(
      `compatibility date ${JSON.stringify(declaration.compatibilityDate)} is outside the wrangler yyyy-mm-dd shape`,
    );
  }
  if (!isInsideProjectPath(declaration.entrypoint)) {
    problems.push(
      `entrypoint ${JSON.stringify(declaration.entrypoint)} is outside the generated project directory`,
    );
  }
  if (!isInsideProjectPath(declaration.assets.directory)) {
    problems.push(
      `assets directory ${JSON.stringify(declaration.assets.directory)} is outside the generated project directory`,
    );
  }
  if (!WRANGLER_HTML_HANDLING.has(declaration.assets.htmlHandling)) {
    problems.push(
      `assets html handling ${JSON.stringify(declaration.assets.htmlHandling)} is outside the wrangler html_handling values`,
    );
  }
  const bindingNames = [
    declaration.assets.binding,
    ...declaration.kvBindings,
    ...declaration.d1Bindings,
    ...declaration.r2Bindings,
    ...producerBindingsOf(declaration).map((producer) => producer.binding),
  ];
  if (bindingNames.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))) {
    problems.push(
      `binding names ${JSON.stringify(bindingNames)} contain a name outside the binding name shape (letters, digits, and underscores, not starting with a digit)`,
    );
  }
  if (new Set(bindingNames).size !== bindingNames.length) {
    problems.push(`binding names ${JSON.stringify(bindingNames)} contain a duplicate`);
  }
  if (problems.length > 0) {
    throw new Error(
      `kamski build: wrangler.jsonc cannot represent the Cloudflare worker declaration: ${problems.join("; ")}`,
    );
  }
}

function queueConsumerConfig(
  declaration: CloudflareWorkerDeclaration,
  jobsQueue: JobsQueueDeclaration,
): Record<string, unknown> {
  const queue = queueNameFor(declaration.name, jobsQueue.binding),
    { consumer } = jobsQueue,
    deadLetterQueue = deadLetterQueueOf(declaration, queue);
  return {
    queue,
    max_retries: jobsQueue.maxAttempts - 1,
    ...(deadLetterQueue === null ? {} : { dead_letter_queue: deadLetterQueue }),
    ...(consumer.batchSize === null ? {} : { max_batch_size: consumer.batchSize }),
    ...(consumer.batchTimeoutMs === null
      ? {}
      : { max_batch_timeout: consumer.batchTimeoutMs / 1000 }),
    ...(consumer.maxConcurrency === null ? {} : { max_concurrency: consumer.maxConcurrency }),
  };
}

export function wranglerJsoncSource(declaration: CloudflareWorkerDeclaration): string {
  assertWranglerRepresentable(declaration);
  const config: Record<string, unknown> = {
    name: declaration.name,
    main: declaration.entrypoint,
    compatibility_date: declaration.compatibilityDate,
    assets: {
      directory: declaration.assets.directory,
      binding: declaration.assets.binding,
      html_handling: declaration.assets.htmlHandling,
      run_worker_first: declaration.assets.runWorkerFirst,
    },
  };
  if (declaration.kvBindings.length > 0) {
    config.kv_namespaces = declaration.kvBindings.map((binding) => ({ binding }));
  }
  if (declaration.r2Bindings.length > 0) {
    config.r2_buckets = declaration.r2Bindings.map((binding) => ({
      binding,
      bucket_name: `${declaration.name}-${binding.toLowerCase().replaceAll("_", "-")}`,
    }));
  }
  const producerBindings = producerBindingsOf(declaration);
  if (producerBindings.length > 0) {
    config.queues = {
      producers: producerBindings.map((producer) => ({
        binding: producer.binding,
        queue: producer.queue,
      })),
      ...(declaration.jobsQueue === null
        ? {}
        : {
            consumers: [queueConsumerConfig(declaration, declaration.jobsQueue)],
          }),
    };
  }
  if (declaration.crons.length > 0) {
    config.triggers = { crons: declaration.crons };
  }
  if (declaration.d1Bindings.length > 0) {
    config.d1_databases = declaration.d1Bindings.map((binding) => ({
      binding,
      database_name: `${declaration.name}-${binding.toLowerCase().replaceAll("_", "-")}`,
    }));
  }
  const retentionComment = deadLetterRetentionComment(declaration);
  return `// Wrangler configuration generated by kamski build. Do not edit by hand.\n${retentionComment === null ? "" : `${retentionComment}\n`}${JSON.stringify(config, null, 2)}\n`;
}
