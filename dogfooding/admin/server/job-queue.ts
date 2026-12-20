import { createMemoryJobQueue, type JobQueue } from "@kamski-js/backend";
import { jobs, type AdminJobPayloads, type JobsCtx } from "./jobs.ts";

export function bindJobEnv(_env: unknown): void {}

export function createJobQueue(ctx: () => JobsCtx): JobQueue<AdminJobPayloads> {
  return createMemoryJobQueue({ ctx, jobs });
}
