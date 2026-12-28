import { nextCronTime, prevCronTime } from "./cron.ts";
import { fireScheduledOccurrence } from "./job-occurrence.ts";
import type { ResolvedJobSchedule } from "./job-schedule.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";

export interface JobScheduleRunner {
  nextRuns(): { cron: string; id: string; job: string; next: Date }[];
  stop(): void;
}

export function startJobSchedules<Ctx>(args: {
  ctx: Ctx | (() => Promise<Ctx> | Ctx);
  jobs: AnyJobsDeclaration;
  onError?(error: unknown, schedule: ResolvedJobSchedule): void;
}): JobScheduleRunner {
  const jobs = assertJobsDeclaration(args.jobs, "startJobSchedules jobs");
  let stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const nextBySchedule = new Map<string, Date>();
  const report = (error: unknown, schedule: ResolvedJobSchedule): void => {
    if (args.onError !== undefined) {
      try {
        args.onError(error, schedule);
      } catch {
        return;
      }
      return;
    }
    console.error(error);
  };
  const fire = async (schedule: ResolvedJobSchedule, scheduledAt: Date): Promise<void> => {
    try {
      const ctx =
        typeof args.ctx === "function" ? await (args.ctx as () => Promise<unknown>)() : args.ctx;
      await fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt });
    } catch (error) {
      report(error, schedule);
    }
  };
  const arm = (schedule: ResolvedJobSchedule, from: Date): void => {
    if (stopped) {
      return;
    }
    const next = nextCronTime(schedule.cron, from);
    nextBySchedule.set(schedule.id, next);
    const delay = Math.min(Math.max(0, next.getTime() - Date.now()), 2_147_483_647);
    const timer = setTimeout(() => {
      timers.delete(timer);
      void fire(schedule, next).then(() => {
        arm(schedule, next);
      });
    }, delay);
    timer.unref();
    timers.add(timer);
  };
  const armCatchUp = (schedule: ResolvedJobSchedule, previous: Date): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      void fire(schedule, previous);
    }, 0);
    timer.unref();
    timers.add(timer);
  };
  const now = new Date();
  for (const schedule of jobs.schedules) {
    arm(schedule, now);
    if (schedule.catchUp === "latest") {
      armCatchUp(schedule, prevCronTime(schedule.cron, now));
    }
  }
  return {
    nextRuns: (): { cron: string; id: string; job: string; next: Date }[] =>
      jobs.schedules.map((schedule) => ({
        cron: schedule.cron,
        id: schedule.id,
        job: schedule.job,
        next: nextBySchedule.get(schedule.id) as Date,
      })),
    stop: (): void => {
      stopped = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    },
  };
}
