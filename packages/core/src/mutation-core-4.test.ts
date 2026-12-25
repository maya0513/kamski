import { describe, expect, it } from "vite-plus/test";
import {
  assertJobMessageSize,
  assertPayloadSchema,
  MAX_JOB_MESSAGE_BYTES,
  validateJobPayload,
} from "./job-payload.ts";

const passthrough = { run: (value: unknown) => ({ ok: true as const, value }) };

function canonical(value: unknown): string {
  return validateJobPayload("alpha", passthrough as never, value).canonical;
}

describe("job payload canonical form", () => {
  it("keeps booleans distinct", () => {
    expect(canonical(true)).toBe("true");
    expect(canonical(false)).toBe("false");
  });

  it("rejects lone surrogates at the range edges", () => {
    expect(() => canonical("\uDFFF")).toThrow("lone surrogates");
    expect(() => canonical("a\uD800")).toThrow("lone surrogates");
    expect(() => canonical("\uFFFF\uD800")).toThrow("lone surrogates");
    expect(canonical("\uFFFF")).toBe('"\uFFFF"');
    expect(canonical("😀")).toBe('"😀"');
  });

  it("accepts nesting at the depth bound and rejects past it", () => {
    let atBound: unknown = null,
      pastBound: unknown = null;
    for (let i = 0; i < 128; i += 1) {
      atBound = [atBound];
    }
    for (let i = 0; i < 129; i += 1) {
      pastBound = [pastBound];
    }
    expect(() => canonical(atBound)).not.toThrow();
    expect(() => canonical(pastBound)).toThrow("nests deeper than 128 levels");
    let objectPastBound: unknown = null;
    for (let i = 0; i < 129; i += 1) {
      objectPastBound = { a: objectPastBound };
    }
    expect(() => canonical(objectPastBound)).toThrow("nests deeper than 128 levels");
  });

  it("names the nested path in rejection messages", () => {
    expect(() => canonical({ a: undefined })).toThrow(
      'job "alpha" payload at $.a is not JSON data',
    );
    const inner: unknown[] = [1, 2, 3];
    Reflect.deleteProperty(inner, 1);
    const sparse: unknown[] = [inner];
    expect(() => canonical(sparse)).toThrow(
      'job "alpha" payload at $[0][1] is missing: sparse arrays do not cross a queue',
    );
    expect(canonical(undefined)).toBe("null");
    const undefinedSchema = { run: () => ({ ok: true as const, value: undefined }) };
    expect(() => validateJobPayload("alpha", undefinedSchema as never, null)).toThrow(
      'job "alpha" payload at $ is not JSON data',
    );
  });

  it("rejects non-index array fields of every shape", () => {
    for (const key of ["01", "-1", "1.5", " 2", "extra"]) {
      const value: unknown[] = [1, 2];
      Object.defineProperty(value, key, { enumerable: true, value: 3 });
      expect(() => canonical(value)).toThrow(`has a non-index field "${key}" that JSON would drop`);
    }
  });

  it("accepts a payload at the byte bound and rejects past it", () => {
    expect(() => canonical("x".repeat(MAX_JOB_MESSAGE_BYTES - 2))).not.toThrow();
    expect(() => canonical("x".repeat(MAX_JOB_MESSAGE_BYTES - 1))).toThrow(
      `is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit`,
    );
  });

  it("accepts a message envelope at the byte bound and rejects past it", () => {
    expect(() => {
      assertJobMessageSize("alpha", { a: "x".repeat(MAX_JOB_MESSAGE_BYTES - 8) });
    }).not.toThrow();
    expect(() => {
      assertJobMessageSize("alpha", { a: "x".repeat(MAX_JOB_MESSAGE_BYTES - 7) });
    }).toThrow(`message is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit`);
    expect(() => {
      assertJobMessageSize("alpha", { a: undefined });
    }).toThrow('job "alpha" payload at $.a is not JSON data');
  });

  it("reports schema issues with their paths and keeps them on the error", () => {
    const issues = [
        { message: "bad root", path: [] },
        { message: "bad name", path: ["user", "name"] },
        { message: "bad age", path: ["user", "age"] },
      ],
      schema = { run: () => ({ issues, ok: false as const }) };
    let caught: unknown;
    try {
      validateJobPayload("alpha", schema as never, {});
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(
      'job "alpha" payload does not match its declared schema: bad root; user.name: bad name; user.age: bad age',
    );
    expect((caught as { issues: unknown }).issues).toEqual(issues);
    expect(Object.isFrozen((caught as { issues: unknown }).issues)).toBe(true);
  });

  it("rejects a payload schema without a run function", () => {
    expect(() => assertPayloadSchema("alpha", { run: 1 })).toThrow(
      'job "alpha" must declare a payload schema: { payload: v.null(), handler } for a job without a payload, or { payload: v.object({ ... }), handler }',
    );
  });
});
