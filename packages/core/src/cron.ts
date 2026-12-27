export interface CronSchedule {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  daysOfMonth: ReadonlySet<number>;
  months: ReadonlySet<number>;
  daysOfWeek: ReadonlySet<number>;
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

interface CronField {
  max: number;
  min: number;
  name: string;
}

const FIELDS: readonly [CronField, CronField, CronField, CronField, CronField] = [
  { max: 59, min: 0, name: "minute" },
  { max: 23, min: 0, name: "hour" },
  { max: 31, min: 1, name: "day of month" },
  { max: 12, min: 1, name: "month" },
  { max: 7, min: 0, name: "day of week" },
];

function parseValue(text: string, field: CronField, expression: string): number {
  if (!/^\d+$/u.test(text)) {
    throw new Error(
      `cron expression ${JSON.stringify(expression)} has an invalid ${field.name} value ${JSON.stringify(text)}`,
    );
  }
  const value = Number(text);
  if (value < field.min || value > field.max) {
    throw new Error(
      `cron expression ${JSON.stringify(expression)} has a ${field.name} value outside ${field.min}-${field.max}: ${value}`,
    );
  }
  return value;
}

function parseField(text: string, field: CronField, expression: string): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const [range, stepText, ...extra] = part.split("/");
    if (range === undefined || range === "" || extra.length > 0) {
      throw new Error(
        `cron expression ${JSON.stringify(expression)} has an invalid ${field.name} field ${JSON.stringify(text)}`,
      );
    }
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/u.test(stepText) || Number(stepText) < 1) {
        throw new Error(
          `cron expression ${JSON.stringify(expression)} has an invalid ${field.name} step ${JSON.stringify(stepText)}`,
        );
      }
      step = Number(stepText);
      if (range !== "*" && !range.includes("-")) {
        throw new Error(
          `cron expression ${JSON.stringify(expression)} has a ${field.name} step without a range ${JSON.stringify(part)}: write "*/${stepText}" for every ${stepText} from ${field.min}, or "${range}-${field.max}/${stepText}" for every ${stepText} from ${range}`,
        );
      }
    }
    let low = field.min,
      high = field.max;
    if (range !== "*") {
      const [lowText, highText, ...rangeExtra] = range.split("-");
      if (lowText === undefined || rangeExtra.length > 0) {
        throw new Error(
          `cron expression ${JSON.stringify(expression)} has an invalid ${field.name} range ${JSON.stringify(range)}`,
        );
      }
      low = parseValue(lowText, field, expression);
      high = highText === undefined ? low : parseValue(highText, field, expression);
      if (high < low) {
        throw new Error(
          `cron expression ${JSON.stringify(expression)} has a reversed ${field.name} range ${JSON.stringify(range)}`,
        );
      }
    }
    for (let value = low; value <= high; value += step) {
      values.add(field.name === "day of week" && value === 7 ? 0 : value);
    }
  }
  return values;
}

export function parseCron(expression: string): CronSchedule {
  if (typeof expression !== "string") {
    throw new TypeError("cron expression must be a string");
  }
  const fields = expression.trim().split(/\s+/u);
  if (fields.length !== 5) {
    throw new Error(
      `cron expression ${JSON.stringify(expression)} must have five fields: minute hour day-of-month month day-of-week`,
    );
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  const daysOfMonth = parseField(dayOfMonth, FIELDS[2], expression),
    daysOfWeek = parseField(dayOfWeek, FIELDS[4], expression);
  return {
    dayOfMonthRestricted: daysOfMonth.size < 31,
    dayOfWeekRestricted: daysOfWeek.size < 7,
    daysOfMonth,
    daysOfWeek,
    hours: parseField(hour, FIELDS[1], expression),
    minutes: parseField(minute, FIELDS[0], expression),
    months: parseField(month, FIELDS[3], expression),
  };
}

export function assertCronExpression(expression: string): string {
  parseCron(expression);
  return expression.trim().replaceAll(/\s+/gu, " ");
}

export function cloudflareCronExpressions(expression: string): string[] {
  const schedule = parseCron(expression),
    fields = assertCronExpression(expression).split(" ");
  if (!schedule.dayOfWeekRestricted) {
    return [[...fields.slice(0, 4), "*"].join(" ")];
  }
  const days = [...schedule.daysOfWeek].toSorted((a, b) => a - b).map((day) => day + 1),
    byDayOfWeek = [...fields.slice(0, 2), "*", fields[3] as string, days.join(",")].join(" ");
  if (!schedule.dayOfMonthRestricted) {
    return [byDayOfWeek];
  }
  const byDayOfMonth = [...fields.slice(0, 4), "*"].join(" "),
    byDayOfWeekOnly = [...fields.slice(0, 2), "*", fields[3] as string, days.join(",")].join(" ");
  return [byDayOfMonth, byDayOfWeekOnly];
}

export function cronTriggerFires(expression: string, trigger: string, scheduledAt: Date): boolean {
  const expressions = cloudflareCronExpressions(expression);
  if (!expressions.includes(trigger)) {
    return false;
  }
  if (expressions.length < 2 || trigger !== expressions[1]) {
    return true;
  }
  return !parseCron(expression).daysOfMonth.has(scheduledAt.getUTCDate());
}

function dayMatches(schedule: CronSchedule, date: Date): boolean {
  const dayOfMonth = schedule.daysOfMonth.has(date.getUTCDate()),
    dayOfWeek = schedule.daysOfWeek.has(date.getUTCDay());
  if (schedule.dayOfMonthRestricted && schedule.dayOfWeekRestricted) {
    return dayOfMonth || dayOfWeek;
  }
  return dayOfMonth && dayOfWeek;
}

function timeMatches(schedule: CronSchedule, date: Date): boolean {
  return schedule.hours.has(date.getUTCHours()) && schedule.minutes.has(date.getUTCMinutes());
}

function advanceTime(schedule: CronSchedule, candidate: Date): void {
  if (schedule.hours.has(candidate.getUTCHours())) {
    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  } else {
    candidate.setUTCMinutes(0, 0, 0);
    candidate.setUTCHours(candidate.getUTCHours() + 1);
  }
}

export function nextCronTime(expression: string, from: Date): Date {
  const schedule = parseCron(expression),
    candidate = new Date(from);
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  for (let guard = 0; guard < 600_000; guard += 1) {
    if (schedule.months.has(candidate.getUTCMonth() + 1)) {
      if (dayMatches(schedule, candidate)) {
        if (timeMatches(schedule, candidate)) {
          return candidate;
        }
        advanceTime(schedule, candidate);
      } else {
        candidate.setUTCHours(0, 0, 0, 0);
        candidate.setUTCDate(candidate.getUTCDate() + 1);
      }
    } else {
      candidate.setUTCDate(1);
      candidate.setUTCHours(0, 0, 0, 0);
      candidate.setUTCMonth(candidate.getUTCMonth() + 1);
    }
  }
  throw new Error(
    `cron expression ${JSON.stringify(expression)} never matches a date: check the day-of-month and month fields`,
  );
}

function retreatTime(schedule: CronSchedule, candidate: Date): void {
  if (schedule.hours.has(candidate.getUTCHours())) {
    candidate.setUTCMinutes(candidate.getUTCMinutes() - 1);
  } else {
    candidate.setUTCMinutes(59, 0, 0);
    candidate.setUTCHours(candidate.getUTCHours() - 1);
  }
}

export function prevCronTime(expression: string, from: Date): Date {
  const schedule = parseCron(expression),
    candidate = new Date(from);
  candidate.setUTCSeconds(0, 0);
  for (let guard = 0; guard < 600_000; guard += 1) {
    if (schedule.months.has(candidate.getUTCMonth() + 1)) {
      if (dayMatches(schedule, candidate)) {
        if (timeMatches(schedule, candidate)) {
          return candidate;
        }
        retreatTime(schedule, candidate);
      } else {
        candidate.setUTCHours(23, 59, 0, 0);
        candidate.setUTCDate(candidate.getUTCDate() - 1);
      }
    } else {
      candidate.setUTCDate(0);
      candidate.setUTCHours(23, 59, 0, 0);
    }
  }
  throw new Error(
    `cron expression ${JSON.stringify(expression)} never matches a date: check the day-of-month and month fields`,
  );
}
