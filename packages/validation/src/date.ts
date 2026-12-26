import { failure, fieldName, makeSchema, type Schema } from "./schema.ts";

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isCalendarDate(value: string): boolean {
  if (value.length !== 10 || value[4] !== "-" || value[7] !== "-") {
    return false;
  }
  const digits = value.slice(0, 4) + value.slice(5, 7) + value.slice(8, 10);
  for (const digit of digits) {
    if (digit < "0" || digit > "9") {
      return false;
    }
  }
  const year = Number(value.slice(0, 4)),
    month = Number(value.slice(5, 7)),
    day = Number(value.slice(8, 10));
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function date(): Schema<string> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "string") {
        return failure(path, "not_a_string", { field: fieldName(path) });
      }
      if (!isCalendarDate(value)) {
        return failure(path, "invalid_date", { field: fieldName(path) });
      }
      return { ok: true, value };
    },
    { format: "date", kind: "string", maxLength: 10 },
  );
}
