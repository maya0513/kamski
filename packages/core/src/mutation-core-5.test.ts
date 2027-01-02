import { describe, expect, it, vi } from "vite-plus/test";
import { d1Binding } from "./bindings.ts";
import { cronTriggerFires, nextCronTime, parseCron, prevCronTime } from "./cron.ts";
import { csv, csvContentDisposition, isCsvOutput, serializeCsv } from "./csv.ts";
import { defineEnv, envVar, resolveEnv } from "./env-declaration.ts";
import { applyRequestId, notifyRequest, requestSnapshot, responseSnapshot } from "./hooks.ts";

describe("bindings and env declarations", () => {
  it("rejects a callable binding value even when it carries the methods", () => {
    const callable = Object.assign(() => undefined, {
      batch: async () => [],
      prepare: () => undefined,
    });
    expect(() => d1Binding({ DB: callable }, "DB")).toThrow("binding is missing");
  });

  it("rejects env names that only match a prefix of the name pattern", () => {
    expect(() => defineEnv({ "APP-ENV": envVar.string() })).toThrow("env var name");
    expect(() => defineEnv({ "9APP": envVar.string() })).toThrow("env var name");
  });

  it("joins every missing variable into the resolve error", () => {
    const declaration = defineEnv({ FIRST: envVar.string(), SECOND: envVar.string() });
    expect(() => resolveEnv(declaration, {})).toThrow(
      "environment declaration is not satisfied:\n- FIRST must be set\n- SECOND must be set",
    );
  });
});

describe("cron parsing and search", () => {
  it("rejects values that only match part of a number", () => {
    for (const expression of [
      "a1-5 * * * *",
      "1a-5 * * * *",
      "5-a9 * * * *",
      "5-9a * * * *",
      "a5 * * * *",
      "5a * * * *",
      "*/a2 * * * *",
      "*/2a * * * *",
    ]) {
      expect(() => parseCron(expression)).toThrow("cron expression");
    }
    expect(parseCron("10-20 * * * *").minutes).toEqual(
      new Set([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]),
    );
    expect(parseCron("5-5 * * * *").minutes).toEqual(new Set([5]));
  });

  it("orders unsorted minute lists when searching", () => {
    expect(nextCronTime("30,10 * * * *", new Date("2026-01-01T00:05:00Z")).toISOString()).toBe(
      "2026-01-01T00:10:00.000Z",
    );
    expect(prevCronTime("30,10 * * * *", new Date("2026-01-01T00:35:00Z")).toISOString()).toBe(
      "2026-01-01T00:30:00.000Z",
    );
  });

  it("finds a leap day across a non-leap century year", () => {
    expect(nextCronTime("0 0 29 2 *", new Date("2099-02-24T00:00:00Z")).toISOString()).toBe(
      "2104-02-29T00:00:00.000Z",
    );
    expect(prevCronTime("0 0 29 2 *", new Date("2101-03-05T00:00:00Z")).toISOString()).toBe(
      "2096-02-29T00:00:00.000Z",
    );
  });

  it("only fires for declared triggers and honors single-sided restriction", () => {
    const januarySecond = new Date("2026-01-02T00:00:00Z");
    expect(cronTriggerFires("0 0 1 * *", "0 0 2 * *", januarySecond)).toBe(false);
    expect(cronTriggerFires("0 0 1 * *", "0 0 1 * *", januarySecond)).toBe(true);
    expect(cronTriggerFires("0 0 * * 1", "0 0 * * 2", januarySecond)).toBe(true);
  });
});

describe("csv output", () => {
  it("recognizes the shared brand symbol and escapes disposition filenames", () => {
    expect(isCsvOutput({ [Symbol.for("kamski.csvOutput")]: true })).toBe(true);
    expect(csvContentDisposition('a"b.csv')).toBe(
      "attachment; filename=\"a_b.csv\"; filename*=UTF-8''a%22b.csv",
    );
    expect(csvContentDisposition("\u{1F600}.csv")).toBe(
      "attachment; filename=\"_.csv\"; filename*=UTF-8''%F0%9F%98%80.csv",
    );
    const output = csv([{ name: "a", value: (row: { a: string }) => row.a }]);
    expect(serializeCsv(output, [{ a: "=1" }])).toBe("a\n'=1\n");
  });
});

describe("request snapshots and hooks", () => {
  it("redacts only exact sensitive header names and sensitive query keys", () => {
    const request = new Request("https://example.com/?apikey=1&TOKEN=2&to\u212Aen=3&plain=4", {
      headers: {
        authorization: "secret",
        "authorization-x": "visible",
        "x-authorization": "visible",
      },
    });
    const snapshot = requestSnapshot(request);
    expect(snapshot.headers.get("authorization")).toBe("[redacted]");
    expect(snapshot.headers.get("authorization-x")).toBe("visible");
    expect(snapshot.headers.get("x-authorization")).toBe("visible");
    expect(snapshot.headers.get("set-cookie")).toBeNull();
    expect(snapshot.url).toBe(
      "https://example.com/?apikey=%5Bredacted%5D&TOKEN=%5Bredacted%5D&to%E2%84%AAen=%5Bredacted%5D&plain=4",
    );
  });

  it("masks credentials, keeps the parsed url, and stamps the request id", () => {
    const credentialed = new Request("https://example.com/path");
    expect(requestSnapshot(credentialed, new URL("https://user:pass@example.com/path")).url).toBe(
      "https://example.com/path",
    );
    const plain = new Request("https://example.com/original");
    const snapshot = requestSnapshot(plain, new URL("https://example.com/parsed?x=1"));
    expect(snapshot.url).toBe("https://example.com/parsed?x=1");
    expect(snapshot.headers.get("x-request-id")).toBe(snapshot.requestId);
    const response = new Response("ok", { headers: { "x-request-id": snapshot.requestId } });
    expect(applyRequestId(response, snapshot)).toBe(response);
    const guarded = new Response("ok", { headers: { "x-request-id": snapshot.requestId } });
    vi.spyOn(guarded.headers, "set").mockImplementation(() => {
      throw new TypeError("immutable");
    });
    expect(applyRequestId(guarded, snapshot)).toBe(guarded);
  });

  it("measures duration from the snapshot start", () => {
    const now = vi.spyOn(performance, "now").mockReturnValueOnce(1000).mockReturnValueOnce(1250);
    try {
      const snapshot = requestSnapshot(new Request("https://example.com/"));
      expect(responseSnapshot(new Response("ok"), snapshot).durationMs).toBe(250);
    } finally {
      now.mockRestore();
    }
  });

  it("contains rejected async hook results", async () => {
    const seen: unknown[] = [];
    const listener = (reason: unknown): void => {
      seen.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const snapshot = requestSnapshot(new Request("https://example.com/"));
      const declared = {
        onRequest: async (): Promise<void> => {
          throw new Error("async hook failed");
        },
      };
      notifyRequest(declared, { ctx: undefined, snapshot });
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});
