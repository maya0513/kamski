import { cloudflareCronExpressions, cronTriggerFires, nextCronTime, prevCronTime } from "./cron.ts";

// 2026-06-01 is a Monday and 2026-06-15 is both the 15th and a Monday, so
// Sixty days of probing at 09:30 cover every combination of the day-of-month
// And day-of-week rules below: both match, either one matches, neither does.
const DAY_MS = 86_400_000;
const BASE_MS = Date.UTC(2026, 5, 1, 9, 30);
const DAY_CAP = 45;

const EXPRESSIONS = {
  both: "30 9 15 * 1",
  dom: "30 9 15 * *",
  dow: "30 9 * * 1",
  sunday: "30 9 * * 7",
};

type ScheduleKind = "both" | "dom" | "dow" | "sunday";

let kind: ScheduleKind = "both";
let day = 0;
let fires = -1;
let expectedFires = -1;
let nextInDays = -1;
let prevAgoDays = -1;
let nextMatches = true;
let prevMatches = true;
let nextEarliest = true;
let prevLatest = true;

const dayRuleMatches = (schedule: ScheduleKind, date: Date): boolean => {
  const dayOfMonth = date.getUTCDate() === 15;
  const monday = date.getUTCDay() === 1;
  if (schedule === "both") {
    return dayOfMonth || monday;
  }
  if (schedule === "dom") {
    return dayOfMonth;
  }
  if (schedule === "dow") {
    return monday;
  }
  return date.getUTCDay() === 0;
};

const instantMatches = (schedule: ScheduleKind, date: Date): boolean =>
  date.getUTCHours() === 9 &&
  date.getUTCMinutes() === 30 &&
  date.getUTCSeconds() === 0 &&
  dayRuleMatches(schedule, date);

const clearProbe = (): void => {
  fires = -1;
  expectedFires = -1;
  nextInDays = -1;
  prevAgoDays = -1;
  nextMatches = true;
  prevMatches = true;
  nextEarliest = true;
  prevLatest = true;
};

export const setSchedule = (schedule: ScheduleKind): void => {
  kind = schedule;
  clearProbe();
};

export const tick = (): void => {
  if (day >= DAY_CAP) {
    return;
  }
  day += 1;
  clearProbe();
};

export const probe = (): void => {
  const at = new Date(BASE_MS + day * DAY_MS);
  const expression = EXPRESSIONS[kind];
  const triggers = cloudflareCronExpressions(expression);
  fires = triggers.filter((trigger) => cronTriggerFires(expression, trigger, at)).length;
  expectedFires = kind !== "both" || dayRuleMatches(kind, at) ? 1 : 0;
  const next = nextCronTime(expression, at);
  const prev = prevCronTime(expression, at);
  nextInDays = (next.getTime() - at.getTime()) / DAY_MS;
  prevAgoDays = (at.getTime() - prev.getTime()) / DAY_MS;
  nextMatches = instantMatches(kind, next);
  prevMatches = instantMatches(kind, prev);
  nextEarliest = true;
  for (let offset = 1; offset < nextInDays; offset += 1) {
    if (instantMatches(kind, new Date(at.getTime() + offset * DAY_MS))) {
      nextEarliest = false;
    }
  }
  prevLatest = true;
  for (let offset = 1; offset < prevAgoDays; offset += 1) {
    if (instantMatches(kind, new Date(at.getTime() - offset * DAY_MS))) {
      prevLatest = false;
    }
  }
};

export const firesMatchDayRule = (): boolean => fires === -1 || fires === expectedFires;

export const nextIsEarliestMatch = (): boolean =>
  nextInDays === -1 || (nextMatches && nextEarliest && nextInDays >= 1 && nextInDays <= 31);

export const prevIsLatestMatch = (): boolean =>
  prevAgoDays === -1 || (prevMatches && prevLatest && prevAgoDays >= 0 && prevAgoDays <= 31);

/** @always */
export const clockNeverRewinds = (before: { day: number }): boolean => day >= before.day;
