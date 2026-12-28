export type JobScheduleCatchUp = "latest" | "skip";
export type JobScheduleDelivery = "direct" | "enqueue";
export type JobScheduleOverlap = "allow" | "skip";

export interface JobSchedule<Payload = unknown> {
  catchUp?: JobScheduleCatchUp;
  cron: string;
  delivery?: JobScheduleDelivery;
  id?: string;
  job: string;
  overlap?: JobScheduleOverlap;
  payload: Payload;
  timeZone: "UTC";
}

export interface ResolvedJobSchedule<Payload = unknown> {
  catchUp: JobScheduleCatchUp;
  cron: string;
  delivery: JobScheduleDelivery;
  id: string;
  job: string;
  overlap: JobScheduleOverlap;
  payload: Payload;
  timeZone: "UTC";
}

export type AnyResolvedJobSchedule = ResolvedJobSchedule<never>;

export function isResolvedJobSchedule(value: unknown): value is ResolvedJobSchedule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const schedule = value as Partial<ResolvedJobSchedule>;
  return (
    typeof schedule.id === "string" &&
    schedule.id !== "" &&
    typeof schedule.cron === "string" &&
    typeof schedule.job === "string" &&
    schedule.timeZone === "UTC" &&
    (schedule.delivery === "enqueue" || schedule.delivery === "direct") &&
    (schedule.overlap === "allow" || schedule.overlap === "skip") &&
    (schedule.catchUp === "skip" || schedule.catchUp === "latest") &&
    "payload" in schedule
  );
}

export function scheduledOccurrenceId(scheduleId: string, scheduledAt: Date): string {
  return `${scheduleId}@${scheduledAt.toISOString()}`;
}
