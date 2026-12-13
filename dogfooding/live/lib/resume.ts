import { requirement, type Requirement } from "@kamski-js/backend";

export function parseLastEventId(value: string | null): number {
  if (value === null || !/^\d+$/u.test(value)) {
    return 0;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

export const resumeRequirement: Requirement<number, unknown> = requirement(
  "resume",
  (request) => ({
    ok: true,
    value: parseLastEventId(request.headers.get("last-event-id")),
  }),
  {
    openapi: {
      description: "Resumes the stream after the given event id.",
      headerParameter: { name: "last-event-id", required: false },
    },
  },
);

export function resumeFrom(querySince: number | undefined, lastEventId: number): number {
  return Math.max(querySince ?? 0, lastEventId);
}
