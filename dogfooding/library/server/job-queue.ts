import { createMemoryJobQueue, type JobQueue } from "@kamski-js/backend";
import { bindDedupeEnv } from "./job-dedupe.ts";
import { jobs, type LibraryJobPayloads, type JobsCtx } from "./jobs.ts";

export function bindJobEnv(env: unknown): void {
  bindDedupeEnv(env);
}

export function createJobQueue(ctx: () => JobsCtx): JobQueue<LibraryJobPayloads> {
  return createMemoryJobQueue({ ctx, jobs });
}
