export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
  fields: string[];
}

const FIELD_DEFS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const;

type FieldDef = (typeof FIELD_DEFS)[number];

function parseBase(base: string, def: FieldDef): [number, number] {
  if (base === "*") {
    return [def.min, def.max];
  }
  if (base.includes("-")) {
    const range = base.split("-");
    if (
      range.length !== 2 ||
      !/^\d+$/u.test(range[0] as string) ||
      !/^\d+$/u.test(range[1] as string)
    ) {
      throw new Error(`invalid ${def.name} range "${base}" in cron expression`);
    }
    const low = Number(range[0]);
    const high = Number(range[1]);
    if (low > high) {
      throw new Error(`reversed ${def.name} range "${base}" in cron expression`);
    }
    return [low, high];
  }
  if (!/^\d+$/u.test(base)) {
    throw new Error(`invalid ${def.name} value "${base}" in cron expression`);
  }
  const value = Number(base);
  return [value, value];
}

function parseStep(part: string, base: string, def: FieldDef): number {
  const slash = part.split("/");
  if (slash.length > 2) {
    throw new Error(`invalid ${def.name} field "${part}" in cron expression`);
  }
  if (slash.length === 1) {
    return 1;
  }
  const stepText = slash[1] as string;
  if (!/^\d+$/u.test(stepText) || Number(stepText) < 1) {
    throw new Error(`invalid ${def.name} step "${stepText}" in cron expression`);
  }
  const step = Number(stepText);
  if (base !== "*" && !base.includes("-")) {
    throw new Error(
      `${def.name} step without a range "${part}": write "*/${step}" for every ${step} from ${def.min}, or "${base}-${def.max}/${step}" for every ${step} from ${base}`,
    );
  }
  return step;
}

function parseField(field: string, def: FieldDef): Set<number> {
  const values = new Set<number>();
  for (const part of field.split(",")) {
    if (part === "") {
      throw new Error(`invalid ${def.name} field "${field}" in cron expression`);
    }
    const base = part.split("/")[0] as string;
    const step = parseStep(part, base, def);
    const [low, high] = parseBase(base, def);
    if (low < def.min || high > def.max) {
      throw new Error(
        `${def.name} value "${base}" is outside ${def.min}-${def.max} in cron expression`,
      );
    }
    for (let value = low; value <= high; value += step) {
      values.add(def.name === "day of week" && value === 7 ? 0 : value);
    }
  }
  return values;
}

export function parseCron(expression: string): CronSchedule {
  if (typeof expression !== "string") {
    throw new TypeError("cron expression must be a string");
  }
  const fields = expression
    .trim()
    .split(/\s+/u)
    .filter((field) => field !== "");
  if (fields.length !== 5) {
    throw new Error(
      `cron expression "${expression}" must have five fields: minute hour day-of-month month day-of-week`,
    );
  }
  const parsed = FIELD_DEFS.map((def, index) => parseField(fields[index] as string, def));
  const daysOfMonth = parsed[2] as Set<number>;
  const daysOfWeek = parsed[4] as Set<number>;
  return {
    minutes: parsed[0] as Set<number>,
    hours: parsed[1] as Set<number>,
    daysOfMonth,
    months: parsed[3] as Set<number>,
    daysOfWeek,
    dayOfMonthRestricted: daysOfMonth.size < 31,
    dayOfWeekRestricted: daysOfWeek.size < 7,
    fields,
  };
}

export function assertCronExpression(expression: string): string {
  return parseCron(expression).fields.join(" ");
}

function dayMatches(schedule: CronSchedule, date: Date): boolean {
  const dom = schedule.daysOfMonth.has(date.getUTCDate());
  const dow = schedule.daysOfWeek.has(date.getUTCDay());
  if (schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted) {
    return dom || dow;
  }
  return dom && dow;
}

// A February 29 schedule can wait eight years across a non-leap century
// Year (2096 to 2104), so the search horizon must span that whole gap
// Before an expression may be reported as never matching.
const SEARCH_DAYS = 366 * 9;

function assertSearchStart(from: Date): void {
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) {
    throw new TypeError("cron search start must be a valid date");
  }
}

function sorted(set: Set<number>): number[] {
  return [...set].toSorted((a, b) => a - b);
}

function candidateInDay(
  day: Date,
  hours: readonly number[],
  minutes: readonly number[],
  threshold: number,
  direction: 1 | -1,
): number | undefined {
  for (const hour of hours) {
    for (const minute of minutes) {
      const candidate = day.getTime() + (hour * 60 + minute) * 60_000;
      if (direction === 1 ? candidate >= threshold : candidate <= threshold) {
        return candidate;
      }
    }
  }
  return undefined;
}

export function nextCronTime(expression: string, from: Date): Date {
  assertSearchStart(from);
  const schedule = parseCron(expression);
  const threshold = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  const firstDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = new Date(firstDay + offset * 86_400_000);
    if (schedule.months.has(day.getUTCMonth() + 1) && dayMatches(schedule, day)) {
      const found = candidateInDay(
        day,
        sorted(schedule.hours),
        sorted(schedule.minutes),
        threshold,
        1,
      );
      if (found !== undefined) {
        return new Date(found);
      }
    }
  }
  throw new Error(`cron expression "${expression}" never matches a date`);
}

export function prevCronTime(expression: string, from: Date): Date {
  assertSearchStart(from);
  const schedule = parseCron(expression);
  const threshold = Math.floor(from.getTime() / 60_000) * 60_000;
  const firstDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const hours = sorted(schedule.hours).toReversed();
  const minutes = sorted(schedule.minutes).toReversed();
  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = new Date(firstDay - offset * 86_400_000);
    if (schedule.months.has(day.getUTCMonth() + 1) && dayMatches(schedule, day)) {
      const found = candidateInDay(day, hours, minutes, threshold, -1);
      if (found !== undefined) {
        return new Date(found);
      }
    }
  }
  throw new Error(`cron expression "${expression}" never matches a date`);
}

export function cloudflareCronExpressions(expression: string): string[] {
  const schedule = parseCron(expression);
  const [minute, hour, dom, month] = schedule.fields as [string, string, string, string];
  const cloudflareDow = [...schedule.daysOfWeek]
    .map((day) => day + 1)
    .toSorted((a, b) => a - b)
    .join(",");
  if (schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted) {
    return [`${minute} ${hour} ${dom} ${month} *`, `${minute} ${hour} * ${month} ${cloudflareDow}`];
  }
  if (schedule.dayOfWeekRestricted) {
    return [`${minute} ${hour} * ${month} ${cloudflareDow}`];
  }
  if (schedule.dayOfMonthRestricted) {
    return [`${minute} ${hour} ${dom} ${month} *`];
  }
  return [`${minute} ${hour} ${dom} ${month} *`];
}

export function cronTriggerFires(expression: string, trigger: string, scheduledAt: Date): boolean {
  const schedule = parseCron(expression);
  if (!cloudflareCronExpressions(expression).includes(trigger)) {
    return false;
  }
  const bothRestricted = schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted;
  const domTrigger = cloudflareCronExpressions(expression)[0] as string;
  const domMatches = schedule.daysOfMonth.has(scheduledAt.getUTCDate());
  return (
    !bothRestricted ||
    (trigger === domTrigger
      ? domMatches
      : !domMatches && schedule.daysOfWeek.has(scheduledAt.getUTCDay()))
  );
}
