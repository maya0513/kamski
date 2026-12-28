import { describe, expect, it } from "vite-plus/test";
import {
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  noContent,
  raw,
  socket,
  sse,
  withResponse,
} from "./outputs.ts";
import { v } from "@kamski-js/validation";

describe("multipart", () => {
  it("wraps a schema and is recognized by the guard", () => {
    const body = multipart(v.object({ name: v.string() }));
    expect(body.kamskiMultipart).toBe(true);
    expect(isMultipartBody(body)).toBe(true);
    expect(isMultipartBody(null)).toBe(false);
    expect(isMultipartBody("x")).toBe(false);
    expect(isMultipartBody({ kamskiMultipart: false })).toBe(false);
  });
});

describe("raw", () => {
  it("declares one content type", () => {
    const output = raw("image/png");
    expect(output.contentType).toBe("image/png");
    expect(output.contentTypes).toEqual(["image/png"]);
    expect(isRawOutput(output)).toBe(true);
    expect(isRawOutput(null)).toBe(false);
    expect(isRawOutput({ contentType: "image/png" })).toBe(false);
  });

  it("declares several content types with parameters", () => {
    const output = raw(["image/png", "image/svg+xml; charset=utf-8"]);
    expect(output.contentType).toBe("image/png");
    expect(output.contentTypes).toEqual(["image/png", "image/svg+xml; charset=utf-8"]);
  });

  it("rejects empty, invalid, and repeated declarations", () => {
    expect(() => raw([])).toThrow("at least one content type");
    expect(() => raw("not a type")).toThrow("raw content type must be a media type");
    expect(() => raw([42 as never])).toThrow("raw content type must be a media type");
    expect(() => raw(["image/png", "IMAGE/PNG; charset=utf-8"])).toThrow("repeat the media type");
  });
});

describe("noContent", () => {
  it("returns one frozen output recognized by the guard", () => {
    const output = noContent();
    expect(output).toBe(noContent());
    expect(Object.isFrozen(output)).toBe(true);
    expect(isNoContentOutput(output)).toBe(true);
    expect(isNoContentOutput(null)).toBe(false);
    expect(isNoContentOutput({})).toBe(false);
    expect(isNoContentOutput(raw("text/plain"))).toBe(false);
  });
});

describe("sse", () => {
  it("declares events with and without an error schema", () => {
    const plain = sse({ tick: v.object({ n: v.number() }) });
    expect(plain.contentType).toBe("text/event-stream");
    expect(plain.error).toBeUndefined();
    expect(isSseOutput(plain)).toBe(true);
    const withError = sse(
      { tick: v.object({ n: v.number() }) },
      { error: v.object({ code: v.string(), message: v.string() }) },
    );
    expect(withError.error).toBeDefined();
    expect(isSseOutput(null)).toBe(false);
    expect(isSseOutput({ contentType: "text/event-stream" })).toBe(false);
  });
});

describe("withResponse", () => {
  it("carries value, headers, and set-cookie extras", () => {
    const plain = withResponse({ ok: true });
    expect(plain.value).toEqual({ ok: true });
    expect(plain.headers).toEqual({});
    expect(plain.setCookies).toEqual([]);
    expect(isWithResponse(plain)).toBe(true);
    const single = withResponse(1, { headers: { "x-a": "b" }, setCookie: "a=b" });
    expect(single.headers).toEqual({ "x-a": "b" });
    expect(single.setCookies).toEqual(["a=b"]);
    const sparse = withResponse(1, { headers: { "x-a": undefined, "x-b": "c" } });
    expect(sparse.headers).toEqual({ "x-b": "c" });
    const many = withResponse(1, { setCookie: ["a=b", "c=d"] });
    expect(many.setCookies).toEqual(["a=b", "c=d"]);
    expect(isWithResponse(null)).toBe(false);
    expect(isWithResponse({ value: 1 })).toBe(false);
  });
});

describe("socket", () => {
  it("wraps message schemas and is recognized by the guard", () => {
    const output = socket({ receive: v.string(), send: v.number() });
    expect(isSocketOutput(output)).toBe(true);
    expect(isSocketOutput(null)).toBe(false);
    expect(isSocketOutput("x")).toBe(false);
    expect(isSocketOutput({})).toBe(false);
  });
});

describe("output declaration edges", () => {
  it("rejects malformed output declarations", () => {
    expect(() => multipart(null as never)).toThrow("multipart body must declare a schema");
    expect(() => raw(42 as never)).toThrow("raw content type must be a media type");
    expect(() => sse(null as never)).toThrow("sse output must declare its events");
    expect(() => socket({} as never)).toThrow(
      "socket output must declare receive and send message schemas",
    );
  });
});
