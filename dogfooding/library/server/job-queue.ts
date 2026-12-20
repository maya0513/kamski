import { createMemoryJobQueue, type JobQueue } from "@kamski-js/backend";
import { jobs, type LibraryJobPayloads, type JobsCtx } from "./jobs.ts";

export function bindJobEnv(_env: unknown): void {}

export function createJobQueue(ctx: () => JobsCtx): JobQueue<LibraryJobPayloads> {
  return createMemoryJobQueue({ ctx, jobs });
}
