import { v } from "@kamski-js/validation";

export const resumeHeaders = v.object({
  "last-event-id": v.optional(v.string()),
});

export const streamError = v.object({
  code: v.literal("stream_error"),
  message: v.string(),
});

export function parseLastEventId(value: string | undefined): number {
  if (value === undefined || !/^\d+$/u.test(value)) {
    return 0;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export function resumeFrom(querySince: number | undefined, lastEventId: number): number {
  return Math.max(querySince ?? 0, lastEventId);
}
