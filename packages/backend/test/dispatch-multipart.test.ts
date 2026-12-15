import { describe, expect, it } from "vite-plus/test";

import { createDispatcher, dispatchRequest, defineEndpoint, multipart } from "../src/index.ts";
import { v } from "@kamski-js/validation";
import { isMultipartBody } from "../src/internal.ts";
import { entryOf } from "./dispatch-helpers.ts";

const uploadBody = multipart(
  v.object({
    file: v.file({ maxSize: 100, types: ["text/plain"] }),
    title: v.string(),
  }),
);

const upload = defineEndpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    method: "POST",
    output: v.object({
      content: v.string(),
      name: v.string(),
      size: v.number(),
      title: v.string(),
      type: v.string(),
    }),
    path: "/upload",
  },
  async (input) => ({
    content: await input.body.file.text(),
    name: input.body.file.name,
    size: input.body.file.size,
    title: input.body.title,
    type: input.body.file.type,
  }),
);

const echo = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/echo",
  },
  (input) => ({ text: input.body.text }),
);

const noBody = defineEndpoint(
  { auth: "public", method: "POST", output: v.object({ ok: v.boolean() }), path: "/nobody" },
  () => ({ ok: true }),
);

const routes = [entryOf(upload), entryOf(echo), entryOf(noBody)];

function textFile(content: string, name = "a.txt", type = "text/plain"): File {
  return new File([content], name, { type });
}

function formRequest(entries: readonly (readonly [string, string | File])[]): Request {
  const form = new FormData();
  for (const [name, value] of entries) {
    form.append(name, value);
  }
  return new Request("http://localhost/upload", { body: form, method: "POST" });
}

describe("multipart endpoints", () => {
  it("hands fields and a typed file value to the handler", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "Report"],
        ["file", textFile("hello file")],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      content: "hello file",
      name: "a.txt",
      size: 10,
      title: "Report",
      type: "text/plain",
    });
  });

  it("works through dispatchRequest as well", async () => {
    const request = formRequest([
      ["title", "T"],
      ["file", textFile("x")],
    ]);
    const response = await dispatchRequest(routes, request, { ctx: null });
    expect(response?.status).toBe(200);
  });

  it("keeps the first value for repeated field names", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "first"],
        ["title", "second"],
        ["file", textFile("x")],
      ]),
    );
    const body = (await response.json()) as { title: string };
    expect(body.title).toBe("first");
  });

  it("rejects an oversized file as a validation failure", async () => {
    const dispatch = createDispatcher(routes, null);
    const bigFile = textFile("x".repeat(101));
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", bigFile],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: string;
      issues: { code: string; path: (string | number)[] }[];
    };
    expect(body.error).toBe("validation_failed");
    expect(body.issues[0]).toMatchObject({ code: "file_too_large", path: ["body", "file"] });
  });

  it("rejects a file of a disallowed type", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", textFile("x", "a.png", "image/png")],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]?.code).toBe("invalid_file_type");
  });

  it("rejects a string where a file is declared", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", "not a file"],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]?.code).toBe("not_a_file");
  });

  it("rejects a missing file field", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(formRequest([["title", "T"]]));
    expect(response.status).toBe(400);
  });

  it("rejects a JSON body sent to a multipart endpoint", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      new Request("http://localhost/upload", {
        body: JSON.stringify({ title: "T" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(415);
    await expect(response.json()).resolves.toEqual({ error: "unsupported_media_type" });
  });

  it("answers the full validation shape when the body is not form data", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      new Request("http://localhost/upload", {
        body: "not multipart",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          code: "invalid_form_data",
          message: "body must be valid form data",
          params: { field: "body" },
          path: ["body"],
        },
      ],
    });
  });
});

describe("v.file and multipart declarations", () => {
  it("validates the file shape structurally", () => {
    const schema = v.file();
    expect(schema.run(textFile("abc")).ok).toBe(true);
    const partials: unknown[] = [
      "text",
      null,
      {},
      { name: "a" },
      { name: "a", type: "text/plain" },
      { name: "a", size: 1, type: "text/plain" },
      { arrayBuffer: "no", name: "a", size: 1, type: "text/plain" },
      {
        arrayBuffer: async () => new ArrayBuffer(0),
        name: "a",
        size: 1,
        type: "text/plain",
      },
    ];
    for (const value of partials) {
      const result = schema.run(value);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("not_a_file");
      }
    }
  });

  it("rejects file-like values that fail exactly one structural check", () => {
    const schema = v.file();
    const valid = {
      arrayBuffer: async (): Promise<ArrayBuffer> => new ArrayBuffer(0),
      name: "a.txt",
      size: 1,
      text: async (): Promise<string> => "",
      type: "text/plain",
    };
    expect(schema.run(valid).ok).toBe(true);
    const without = (key: string): Record<string, unknown> =>
      Object.fromEntries(Object.entries(valid).filter(([name]) => name !== key));
    const defects: unknown[] = [
      { ...valid, name: 42 },
      { ...valid, type: 42 },
      { ...valid, size: "1" },
      { ...valid, arrayBuffer: "no" },
      { ...valid, text: "no" },
      without("name"),
      without("type"),
      without("size"),
      without("arrayBuffer"),
      without("text"),
    ];
    for (const value of defects) {
      const result = schema.run(value);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("not_a_file");
      }
    }
  });

  it("reports file constraint failures with their exact messages", () => {
    expect(v.file().run("text")).toEqual({
      issues: [
        {
          code: "not_a_file",
          message: "value must be a file",
          params: { field: "value" },
          path: [],
        },
      ],
      ok: false,
    });
    expect(v.file({ maxSize: 3 }).run(textFile("abcd"))).toEqual({
      issues: [
        {
          code: "file_too_large",
          message: "value must be at most 3 bytes",
          params: { field: "value", maxSize: 3 },
          path: [],
        },
      ],
      ok: false,
    });
    expect(v.file({ types: ["image/png"] }).run(textFile("abc"))).toEqual({
      issues: [
        {
          code: "invalid_file_type",
          message: "value must be a file of one of these types: image/png",
          params: { field: "value", types: "image/png" },
          path: [],
        },
      ],
      ok: false,
    });
  });

  it("accepts a file at exactly the declared size limit", () => {
    const schema = v.file({ maxSize: 3 });
    expect(schema.run(textFile("abc")).ok).toBe(true);
    expect(schema.run(textFile("abcd")).ok).toBe(false);
  });

  it("compares file types by MIME essence, ignoring parameters", () => {
    const schema = v.file({ types: ["text/plain"] });
    expect(schema.run(textFile("abc", "a.txt", "text/plain;charset=utf-8")).ok).toBe(true);
    expect(schema.run(textFile("abc", "a.txt", "text/html;charset=utf-8")).ok).toBe(false);
  });

  it("trims whitespace around the declared types before comparing essences", () => {
    const schema = v.file({ types: [" text/plain "] });
    expect(schema.run(textFile("abc")).ok).toBe(true);
  });

  it("accepts a file matching any one of the declared types", () => {
    const schema = v.file({ types: ["image/png", "text/plain"] });
    expect(schema.run(textFile("abc")).ok).toBe(true);
    expect(schema.run(textFile("abc", "a.txt", "image/png")).ok).toBe(true);
    expect(schema.run(textFile("abc", "a.txt", "text/html")).ok).toBe(false);
  });

  it("marks multipart declarations distinctly", () => {
    const schema = v.object({ title: v.string() });
    const wrapped = multipart(schema);
    expect(wrapped.kamskiMultipart).toBe(true);
    expect(wrapped.schema).toBe(schema);
    expect(isMultipartBody(wrapped)).toBe(true);
    expect(isMultipartBody(schema)).toBe(false);
    expect(isMultipartBody(null)).toBe(false);
    expect(isMultipartBody({})).toBe(false);
  });
});
