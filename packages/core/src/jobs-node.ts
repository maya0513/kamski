import { nextCronTime, prevCronTime } from "./cron.ts";
import { fireScheduledOccurrence } from "./job-occurrence.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";
import type { AnyResolvedJobSchedule } from "./job-schedule.ts";

export interface JobScheduleRunner {
  nextRuns(): { cron: string; id: string; job: string; next: Date }[];
  stop(): void;
}

export function startJobSchedules<Ctx>(options: {
  ctx(): Ctx | Promise<Ctx>;
  jobs: AnyJobsDeclaration<Ctx>;
  onError?(error: unknown, schedule: { cron: string; id: string; job: string }): void;
}): JobScheduleRunner {
  const timers = new Set<ReturnType<typeof setTimeout>>(),
    entries: { cron: string; id: string; job: string; next: Date }[] = [];
  const state = { stopped: false };

  const fire = async (schedule: AnyResolvedJobSchedule, at: Date): Promise<void> => {
    try {
      await fireScheduledOccurrence({
        ctx: await options.ctx(),
        jobs: options.jobs,
        schedule,
        scheduledAt: at,
      });
    } catch (error) {
      if (options.onError === undefined) {
        console.error(`scheduled job "${schedule.job}" failed`, error);
      } else {
        options.onError(error, schedule);
      }
    }
  };

  const scheduleOne = (schedule: AnyResolvedJobSchedule, from: Date): void => {
    const at = nextCronTime(schedule.cron, from),
      entry = entries.find((candidate) => candidate.id === schedule.id);
    if (entry === undefined) {
      entries.push({ cron: schedule.cron, id: schedule.id, job: schedule.job, next: at });
    } else {
      entry.next = at;
    }
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        if (!state.stopped) {
          scheduleOne(schedule, at);
          void fire(schedule, at);
        }
      },
      Math.max(0, at.getTime() - Date.now()),
    );
    (timer as { unref?(): void }).unref?.();
    timers.add(timer);
  };

  for (const schedule of options.jobs.schedules) {
    scheduleOne(schedule, new Date());
    if (schedule.catchUp === "latest") {
      void fire(schedule, prevCronTime(schedule.cron, new Date()));
    }
  }

  return {
    nextRuns: (): { cron: string; id: string; job: string; next: Date }[] =>
      entries.map((entry) => ({
        cron: entry.cron,
        id: entry.id,
        job: entry.job,
        next: entry.next,
      })),
    stop: (): void => {
      state.stopped = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    },
  };
}
