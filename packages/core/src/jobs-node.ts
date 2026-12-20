import { nextCronTime } from "./cron.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";

export interface JobScheduleRunner {
  nextRuns(): { cron: string; job: string; next: Date }[];
  stop(): void;
}

export function startJobSchedules<Ctx>(options: {
  ctx(): Ctx | Promise<Ctx>;
  jobs: AnyJobsDeclaration<Ctx>;
  onError?(error: unknown, schedule: { cron: string; job: string }): void;
}): JobScheduleRunner {
  const timers = new Set<ReturnType<typeof setTimeout>>(),
    entries: { cron: string; job: string; next: Date }[] = [];
  const state = { stopped: false };

  const scheduleOne = (schedule: { cron: string; job: string; payload: unknown }): void => {
    const at = nextCronTime(schedule.cron, new Date()),
      entry = entries.find(
        (candidate) => candidate.cron === schedule.cron && candidate.job === schedule.job,
      );
    if (entry === undefined) {
      entries.push({ cron: schedule.cron, job: schedule.job, next: at });
    } else {
      entry.next = at;
    }
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        void (async (): Promise<void> => {
          try {
            await options.jobs.run(await options.ctx(), schedule.job, schedule.payload, {
              scheduledAt: at,
            });
          } catch (error) {
            if (options.onError === undefined) {
              console.error(`scheduled job "${schedule.job}" failed`, error);
            } else {
              options.onError(error, schedule);
            }
          }
          if (!state.stopped) {
            scheduleOne(schedule);
          }
        })();
      },
      Math.max(0, at.getTime() - Date.now()),
    );
    (timer as { unref?(): void }).unref?.();
    timers.add(timer);
  };

  for (const schedule of options.jobs.schedules) {
    scheduleOne(schedule);
  }

  return {
    nextRuns: (): { cron: string; job: string; next: Date }[] =>
      entries.map((entry) => ({ cron: entry.cron, job: entry.job, next: entry.next })),
    stop: (): void => {
      state.stopped = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    },
  };
}
