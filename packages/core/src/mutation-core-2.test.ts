import { describe, expect, it } from "vite-plus/test";
import { assertKnownKeys } from "./assert.ts";
import { normalizeClientIp } from "./client-ip.ts";
import { cloudflareCronExpressions, prevCronTime } from "./cron.ts";
import { csv, csvContentDisposition, serializeCsv } from "./csv.ts";
import { envVar } from "./env-declaration.ts";
import { createOrderLog, recordOrder, shiftOrderLog } from "./order-log.ts";
import { deepFreezePlain, mutable } from "./record.ts";
import { requestUrlParts } from "./routing/match.ts";

describe("declaration messages", () => {
  it("joins the known keys in the unknown key message", () => {
    expect(() => {
      assertKnownKeys({ allowed: ["alpha", "beta"], value: { gamma: 1 }, where: "thing" });
    }).toThrow('thing has an unknown field "gamma": known fields are alpha, beta');
  });

  it("names the env var kind in the unknown option message", () => {
    expect(() => envVar.string({ bogus: 1 } as never)).toThrow(
      'env var string has an unknown option "bogus": known options are default, developmentDefault, expose, optional, minLength, pattern',
    );
  });
});

describe("client ip forms", () => {
  it("normalizes a plain IPv4 address", () => {
    expect(normalizeClientIp("192.168.001.010")).toBe("192.168.1.10");
    expect(normalizeClientIp("10.0.0.1")).toBe("10.0.0.1");
  });
});

describe("cron retreat boundaries", () => {
  it("sorts converted Cloudflare days of week", () => {
    expect(cloudflareCronExpressions("0 9 * * 5,1")).toEqual(["0 9 * * 2,6"]);
    expect(cloudflareCronExpressions("0 9 * * 6,0,3")).toEqual(["0 9 * * 1,4,7"]);
  });

  it("retreats to the last minute of the previous matching hour", () => {
    expect(prevCronTime("45 9 * * *", new Date("2026-12-15T10:30:00Z")).toISOString()).toBe(
      "2026-12-15T09:45:00.000Z",
    );
  });

  it("drops seconds and milliseconds from the starting time", () => {
    expect(prevCronTime("* * * * *", new Date("2026-12-15T10:30:45.123Z")).toISOString()).toBe(
      "2026-12-15T10:30:00.000Z",
    );
  });

  it("retreats across days at the end of the day", () => {
    expect(prevCronTime("45 23 1 * *", new Date("2026-12-15T10:30:00Z")).toISOString()).toBe(
      "2026-12-01T23:45:00.000Z",
    );
  });

  it("retreats across months at the end of the day", () => {
    expect(prevCronTime("45 23 1 1 *", new Date("2026-12-15T10:30:00Z")).toISOString()).toBe(
      "2026-01-01T23:45:00.000Z",
    );
    expect(prevCronTime("45 23 31 1 *", new Date("2026-12-15T10:30:00Z")).toISOString()).toBe(
      "2026-01-31T23:45:00.000Z",
    );
  });
});

describe("csv declaration and cells", () => {
  const column = { name: "a", value: (row: { a: unknown }) => row.a as never };

  it("rejects a non-array columns declaration with the exact message", () => {
    expect(() => csv("a" as never)).toThrow(
      "csv columns must declare the column names and value extractors",
    );
    expect(() => csv(null as never)).toThrow(
      "csv columns must declare the column names and value extractors",
    );
  });

  it("rejects a non-object column with the exact message", () => {
    expect(() => csv(["a"] as never)).toThrow(
      "csv columns must declare a name and a value extractor for each column",
    );
  });

  it("rejects a non-string column name with the exact message", () => {
    expect(() => csv([{ name: 1, value: () => "x" }] as never)).toThrow(
      "csv column name must be a non-empty string",
    );
  });

  it("rejects a non-string filename with the exact message", () => {
    expect(() => csv([column], { filename: 1 } as never)).toThrow(
      "csv filename must be a non-empty file name",
    );
  });

  it("rejects an unsupported cell value with the exact message", () => {
    expect(() => serializeCsv(csv([column]), [{ a: {} }])).toThrow(
      "csv value must be a string, number, bigint, boolean, date, null, or undefined",
    );
  });

  it("only neutralizes a formula marker at the start of the cell", () => {
    expect(serializeCsv(csv([column]), [{ a: "x=y" }, { a: " =y" }, { a: "=y" }])).toBe(
      "a\nx=y\n' =y\n'=y\n",
    );
  });

  it("encodes parentheses and asterisks in a non-ASCII filename", () => {
    expect(csvContentDisposition("é()*")).toBe(
      "attachment; filename=\"_()*\"; filename*=UTF-8''%C3%A9%28%29%2A",
    );
    expect(csvContentDisposition("abcé")).toBe(
      "attachment; filename=\"abc_\"; filename*=UTF-8''abc%C3%A9",
    );
    expect(csvContentDisposition("plain.csv")).toBe('attachment; filename="plain.csv"');
  });
});

describe("order log compaction guards", () => {
  it("keeps the consumed prefix below the compaction thresholds", () => {
    const log = createOrderLog(),
      entries = new Map<string, { order: number }>();
    for (let i = 0; i < 10; i += 1) {
      entries.set(`k${i}`, { order: i });
      recordOrder(log, entries, { key: `k${i}`, order: i });
    }
    for (let i = 0; i < 6; i += 1) {
      shiftOrderLog(log);
    }
    recordOrder(log, entries, { key: "next", order: 10 });
    expect(log.head).toBe(6);
    expect(log.keys).toHaveLength(11);
    expect(shiftOrderLog(log)).toEqual({ key: "k6", order: 6 });
  });

  it("keeps the consumed prefix when it is under half the log", () => {
    const log = createOrderLog(),
      entries = new Map<string, { order: number }>();
    for (let i = 0; i < 3000; i += 1) {
      entries.set(`k${i}`, { order: i });
      recordOrder(log, entries, { key: `k${i}`, order: i });
    }
    for (let i = 0; i < 1024; i += 1) {
      shiftOrderLog(log);
    }
    recordOrder(log, entries, { key: "next", order: 3000 });
    expect(log.head).toBe(1024);
    expect(log.keys).toHaveLength(3001);
    expect(shiftOrderLog(log)).toEqual({ key: "k1024", order: 1024 });
  });
});

describe("record freezing", () => {
  it("marks mutable values with the shared symbol", () => {
    const value = mutable({ a: 1 });
    expect(Reflect.get(value, Symbol.for("kamski.mutable"))).toBe(true);
  });

  it("rejects a non-object mutable value with the exact message", () => {
    expect(() => mutable(null as never)).toThrow(
      "mutable: declare mutable ctx state with an object or array value",
    );
    expect(() => mutable(1 as never)).toThrow(
      "mutable: declare mutable ctx state with an object or array value",
    );
  });

  it("does not freeze non-plain nested values", () => {
    const date = new Date("2026-01-01T00:00:00Z"),
      holder = deepFreezePlain({ date });
    expect(Object.isFrozen(holder)).toBe(true);
    expect(Object.isFrozen(date)).toBe(false);
  });

  it("does not freeze values behind non-enumerable properties", () => {
    const inner = { a: 1 },
      holder: Record<string, unknown> = {};
    Object.defineProperty(holder, "inner", { enumerable: false, value: inner });
    deepFreezePlain(holder);
    expect(Object.isFrozen(holder)).toBe(true);
    expect(Object.isFrozen(inner)).toBe(false);
  });
});

describe("request url parts", () => {
  it("keeps the raw path for every special scheme", () => {
    for (const scheme of ["http", "https", "ws", "wss"]) {
      expect(requestUrlParts(`${scheme}://example.com/a/../b?x=1#frag`)).toEqual({
        pathname: "/a/../b",
        search: "?x=1",
      });
    }
  });

  it("falls back to URL parsing when the authority holds a query marker", () => {
    expect(requestUrlParts("http://example.com?x/path")).toEqual({
      pathname: "/",
      search: "?x/path",
    });
  });

  it("falls back to URL parsing when the authority holds a fragment marker", () => {
    expect(requestUrlParts("http://example.com#x/path")).toEqual({ pathname: "/", search: "" });
  });

  it("falls back to URL parsing when the authority holds a backslash", () => {
    expect(requestUrlParts(String.raw`http://example.com\a/../b`)).toEqual({
      pathname: "/b",
      search: "",
    });
  });

  it("uses URL parsing for non-special schemes", () => {
    expect(requestUrlParts("ftp://example.com/a/../b?x=1")).toEqual({
      pathname: "/b",
      search: "?x=1",
    });
  });

  it("splits search and fragment in the raw path", () => {
    expect(requestUrlParts("https://example.com/a/b?x=1&y=2#frag")).toEqual({
      pathname: "/a/b",
      search: "?x=1&y=2",
    });
    expect(requestUrlParts("https://example.com/a/b#frag?x=1")).toEqual({
      pathname: "/a/b",
      search: "",
    });
  });
});
