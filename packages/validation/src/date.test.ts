import { describe, expect, it } from "vite-plus/test";
import { v } from "./index.ts";

describe("v.date", () => {
  it("accepts calendar dates unchanged, including leap days", () => {
    for (const value of [
      "2027-01-09",
      "2024-02-29",
      "2000-02-29",
      "0001-01-01",
      "9999-12-31",
      "2027-04-30",
      "2027-09-30",
      "2027-11-30",
      "2027-01-01",
    ]) {
      expect(v.date().run(value)).toEqual({ ok: true, value });
    }
  });

  it("describes itself as a string with the date format", () => {
    expect(v.date().description).toEqual({ format: "date", kind: "string", maxLength: 10 });
  });

  it("rejects non-strings as not_a_string", () => {
    expect(v.date().run(20_270_109)).toEqual({
      ok: false,
      issues: [
        {
          code: "not_a_string",
          message: "value must be a string",
          params: { field: "value" },
          path: [],
        },
      ],
    });
  });

  it("rejects dates that do not exist on the calendar", () => {
    for (const value of [
      "0000-01-01",
      "0000-02-29",
      "2027-02-29",
      "1900-02-29",
      "2100-02-29",
      "2027-02-30",
      "2027-04-31",
      "2027-06-31",
      "2027-09-31",
      "2027-11-31",
      "2027-13-01",
      "2027-00-01",
      "2027-01-00",
      "2027-01-32",
    ]) {
      expect(v.date().run(value), value).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_date",
            message: "value must be a calendar date in YYYY-MM-DD form",
            params: { field: "value" },
            path: [],
          },
        ],
      });
    }
  });

  it("rejects other shapes without trimming or reformatting them first", () => {
    for (const value of [
      "",
      "2027-1-09",
      "2027-01-9",
      "27-01-09",
      "2027/01/09",
      "2027/01-09",
      "2027-01/09",
      "2027- 1-09",
      "2e27-01-09",
      "2027-01-09T00:00:00Z",
      " 2027-01-09",
      "2027-01-09 ",
      "2027-01",
      "abcd-ef-gh",
      "+2027-01-09",
      "10000-01-01",
    ]) {
      const result = v.date().run(value);
      expect(result.ok, value).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("invalid_date");
      }
    }
  });

  it("reports the field name inside an object", () => {
    expect(v.object({ date: v.date() }).run({ date: "2027-02-29" })).toEqual({
      ok: false,
      issues: [
        {
          code: "invalid_date",
          message: "date must be a calendar date in YYYY-MM-DD form",
          params: { field: "date" },
          path: ["date"],
        },
      ],
    });
  });
});
