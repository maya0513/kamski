import { createMemoryJobQueue, type JobQueue } from "@kamski-js/backend";
import { jobs, type JobsCtx } from "./jobs.ts";

export function bindJobEnv(_env: unknown): void {}

export function createJobQueue(ctx: () => JobsCtx): JobQueue {
  return createMemoryJobQueue({ ctx, jobs });
}
