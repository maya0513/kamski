import { describe, expect, it } from "vite-plus/test";
import {
  assertCronExpression,
  cloudflareCronExpressions,
  cronTriggerFires,
  nextCronTime,
  parseCron,
  prevCronTime,
} from "./cron.ts";

describe("cron expressions", () => {
  it("computes the next UTC time", () => {
    expect(nextCronTime("0 * * * *", new Date("2026-12-15T10:30:00Z")).toISOString()).toBe(
      "2026-12-15T11:00:00.000Z",
    );
    expect(nextCronTime("*/15 * * * *", new Date("2026-12-15T10:07:00Z")).toISOString()).toBe(
      "2026-12-15T10:15:00.000Z",
    );
    expect(nextCronTime("30 9 1 * *", new Date("2026-12-15T10:00:00Z")).toISOString()).toBe(
      "2027-01-01T09:30:00.000Z",
    );
    expect(nextCronTime("0 0 29 2 *", new Date("2027-03-01T00:00:00Z")).toISOString()).toBe(
      "2028-02-29T00:00:00.000Z",
    );
    expect(nextCronTime("0 0 * * 1", new Date("2026-12-15T00:00:00Z")).toISOString()).toBe(
      "2026-12-21T00:00:00.000Z",
    );
    expect(nextCronTime("0 0 1 * 1", new Date("2026-12-15T00:00:00Z")).toISOString()).toBe(
      "2026-12-21T00:00:00.000Z",
    );
    expect(nextCronTime("0 9-17/2 * * *", new Date("2026-12-15T10:00:00Z")).toISOString()).toBe(
      "2026-12-15T11:00:00.000Z",
    );
    expect(nextCronTime("0,30 * * * *", new Date("2026-12-15T10:10:00Z")).toISOString()).toBe(
      "2026-12-15T10:30:00.000Z",
    );
    expect(nextCronTime("0 0 * * 7", new Date("2026-12-15T00:00:00Z")).toISOString()).toBe(
      "2026-12-20T00:00:00.000Z",
    );
    expect(assertCronExpression(" 0   * * * * ")).toBe("0 * * * *");
    expect(parseCron("* * * * *").minutes.size).toBe(60);
  });

  it("computes the previous UTC time", () => {
    expect(prevCronTime("0 * * * *", new Date("2026-12-15T11:30:00Z")).toISOString()).toBe(
      "2026-12-15T11:00:00.000Z",
    );
    expect(prevCronTime("0 * * * *", new Date("2026-12-15T11:00:00Z")).toISOString()).toBe(
      "2026-12-15T11:00:00.000Z",
    );
    expect(prevCronTime("*/15 * * * *", new Date("2026-12-15T10:07:00Z")).toISOString()).toBe(
      "2026-12-15T10:00:00.000Z",
    );
    expect(prevCronTime("30 9 1 * *", new Date("2026-12-15T10:00:00Z")).toISOString()).toBe(
      "2026-12-01T09:30:00.000Z",
    );
    expect(prevCronTime("0 0 29 2 *", new Date("2027-03-01T00:00:00Z")).toISOString()).toBe(
      "2024-02-29T00:00:00.000Z",
    );
    expect(prevCronTime("0 0 * * 1", new Date("2026-12-15T00:00:00Z")).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
    expect(prevCronTime("0 9-17/2 * * *", new Date("2026-12-15T10:00:00Z")).toISOString()).toBe(
      "2026-12-15T09:00:00.000Z",
    );
    expect(() => prevCronTime("0 0 31 2 *", new Date("2026-01-01T00:00:00Z"))).toThrow(
      "never matches",
    );
  });

  it("converts the day of week to the Cloudflare numbering", () => {
    expect(cloudflareCronExpressions("0 * * * *")).toEqual(["0 * * * *"]);
    expect(cloudflareCronExpressions("0 9 * * 0")).toEqual(["0 9 * * 1"]);
    expect(cloudflareCronExpressions("0 9 * * 1")).toEqual(["0 9 * * 2"]);
    expect(cloudflareCronExpressions("0 9 * * 6")).toEqual(["0 9 * * 7"]);
    expect(cloudflareCronExpressions("0 9 * * 7")).toEqual(["0 9 * * 1"]);
    expect(cloudflareCronExpressions("0 9 * * 1-5")).toEqual(["0 9 * * 2,3,4,5,6"]);
    expect(cloudflareCronExpressions("0 9 * * 0,6")).toEqual(["0 9 * * 1,7"]);
    expect(cloudflareCronExpressions("0 9 1 * *")).toEqual(["0 9 1 * *"]);
    expect(cloudflareCronExpressions("0 9 1 * 1")).toEqual(["0 9 1 * *", "0 9 * * 2"]);
    expect(cloudflareCronExpressions("0 9 */2 3 1-5")).toEqual([
      "0 9 */2 3 *",
      "0 9 * 3 2,3,4,5,6",
    ]);
  });

  it("treats a field covering every day as unrestricted, however it is spelled", () => {
    expect(parseCron("0 0 */1 * 1").dayOfMonthRestricted).toBe(false);
    expect(parseCron("0 0 1-31 * 1").dayOfMonthRestricted).toBe(false);
    expect(parseCron("0 0 1 * 0-6").dayOfWeekRestricted).toBe(false);
    expect(parseCron("0 0 */2 * 1").dayOfMonthRestricted).toBe(true);
    expect(cloudflareCronExpressions("0 9 */1 * 1")).toEqual(["0 9 * * 2"]);
    expect(cloudflareCronExpressions("0 9 1 * 0-6")).toEqual(["0 9 1 * *"]);
    expect(nextCronTime("0 0 */1 * 1", new Date("2026-12-15T00:00:00Z")).toISOString()).toBe(
      "2026-12-21T00:00:00.000Z",
    );
  });

  it("fires a split schedule once on a day matching both fields", () => {
    const mondayTheFirst = new Date("2026-06-01T09:00:00Z");
    expect(mondayTheFirst.getUTCDay()).toBe(1);
    expect(cronTriggerFires("0 9 1 * 1", "0 9 1 * *", mondayTheFirst)).toBe(true);
    expect(cronTriggerFires("0 9 1 * 1", "0 9 * * 2", mondayTheFirst)).toBe(false);
    expect(cronTriggerFires("0 9 1 * 1", "0 9 * * 2", new Date("2026-06-08T09:00:00Z"))).toBe(true);
    expect(cronTriggerFires("0 9 1 * 1", "0 9 2 * *", mondayTheFirst)).toBe(false);
    expect(cronTriggerFires("0 9 * * 1", "0 9 * * 2", mondayTheFirst)).toBe(true);
  });

  it("rejects invalid expressions", () => {
    expect(() => parseCron("* * * *")).toThrow("must have five fields");
    expect(() => parseCron("61 * * * *")).toThrow("outside 0-59");
    expect(() => parseCron("x * * * *")).toThrow("invalid minute value");
    expect(() => parseCron("*/0 * * * *")).toThrow("invalid minute step");
    expect(() => parseCron("*/x * * * *")).toThrow("invalid minute step");
    expect(() => parseCron("5-2 * * * *")).toThrow("reversed minute range");
    expect(() => parseCron("1-2-3 * * * *")).toThrow("invalid minute range");
    expect(() => parseCron("1/2/3 * * * *")).toThrow("invalid minute field");
    expect(() => parseCron("2/5 * * * *")).toThrow(
      'minute step without a range "2/5": write "*/5" for every 5 from 0, or "2-59/5" for every 5 from 2',
    );
    expect(() => parseCron("0 0 1/2 * *")).toThrow(
      'day of month step without a range "1/2": write "*/2" for every 2 from 1, or "1-31/2" for every 2 from 1',
    );
    expect(() => parseCron("0,2/5 * * * *")).toThrow("step without a range");
    expect(parseCron("2-59/5 * * * *").minutes).toEqual(
      new Set([2, 7, 12, 17, 22, 27, 32, 37, 42, 47, 52, 57]),
    );
    expect(() => parseCron(", * * * *")).toThrow("invalid minute field");
    expect(() => parseCron(42 as never)).toThrow("must be a string");
    expect(() => nextCronTime("0 0 31 2 *", new Date("2026-01-01T00:00:00Z"))).toThrow(
      "never matches",
    );
  });
});

describe("cron trigger edges", () => {
  it("fires for its own trigger without re-checking the scheduled time", () => {
    expect(cronTriggerFires("0 9 * * *", "0 9 * * *", new Date("2026-12-15T10:00:00Z"))).toBe(true);
  });

  it("converts a full week day-of-week range to the cloudflare numbering", () => {
    expect(cloudflareCronExpressions("0 9 * * 0-6")).toEqual(["0 9 * * *"]);
  });

  it("walks back past a matching day whose time is still ahead", () => {
    expect(prevCronTime("0 9 * * *", new Date("2026-12-15T08:00:00Z")).toISOString()).toBe(
      "2026-12-14T09:00:00.000Z",
    );
  });
});

describe("cron search boundaries", () => {
  it("crosses the eight-year leap gap around a non-leap century year", () => {
    expect(nextCronTime("0 0 29 2 *", new Date("2096-02-29T00:00:00Z")).toISOString()).toBe(
      "2104-02-29T00:00:00.000Z",
    );
    expect(prevCronTime("0 0 29 2 *", new Date("2104-02-28T00:00:00Z")).toISOString()).toBe(
      "2096-02-29T00:00:00.000Z",
    );
    expect(nextCronTime("0 0 29 2 *", new Date("2396-03-01T00:00:00Z")).toISOString()).toBe(
      "2400-02-29T00:00:00.000Z",
    );
  });

  it("rejects an invalid search start instead of reporting no match", () => {
    expect(() => nextCronTime("* * * * *", new Date(Number.NaN))).toThrow(TypeError);
    expect(() => nextCronTime("* * * * *", new Date(Number.NaN))).toThrow("valid date");
    expect(() => prevCronTime("* * * * *", new Date("not a date"))).toThrow("valid date");
    expect(() => nextCronTime("* * * * *", "2026-01-01" as never)).toThrow("valid date");
  });
});
