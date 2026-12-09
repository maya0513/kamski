import { describe, expect, it } from "vite-plus/test";

import {
  createDispatcher,
  endpoint,
  multipart,
  route,
  v,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

const stringArray = v.array(v.string());

const textFiles = v.array(v.file({ types: ["text/plain"] }));

const batchBody = multipart(
  v.object({
    notes: v.optional(stringArray),
    photos: textFiles,
    tags: stringArray,
    title: v.string(),
  }),
);

const batchOutput = v.object({
  notes: v.optional(stringArray),
  photoNames: stringArray,
  tags: stringArray,
  title: v.string(),
});

const batch = endpoint(
  {
    auth: "public",
    input: { body: batchBody },
    method: "POST",
    output: batchOutput,
    path: "/batch",
  },
  async (input) => {
    const base = {
      photoNames: input.body.photos.map((photo) => photo.name),
      tags: input.body.tags,
      title: input.body.title,
    };
    return input.body.notes === undefined ? base : { ...base, notes: input.body.notes };
  },
);

function textFile(content: string, name = "a.txt"): File {
  return new File([content], name, { type: "text/plain" });
}

function batchRequest(entries: readonly (readonly [string, string | File])[]): Request {
  const form = new FormData();
  for (const [name, value] of entries) {
    form.append(name, value);
  }
  return new Request("http://localhost/batch", { body: form, method: "POST" });
}

describe("multipart array fields", () => {
  it("collects every entry for fields declared as arrays and keeps the first for scalars", async () => {
    const dispatch = createDispatcher([entryOf(batch)], null);
    const response = await dispatch(
      batchRequest([
        ["title", "first"],
        ["title", "second"],
        ["tags", "a"],
        ["tags", "b"],
        ["tags", "c"],
        ["photos", textFile("one", "one.txt")],
        ["photos", textFile("two", "two.txt")],
        ["notes", "n1"],
        ["notes", "n2"],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      notes: ["n1", "n2"],
      photoNames: ["one.txt", "two.txt"],
      tags: ["a", "b", "c"],
      title: "first",
    });
  });

  it("wraps a single entry for an array field and omits an absent optional array", async () => {
    const dispatch = createDispatcher([entryOf(batch)], null);
    const response = await dispatch(
      batchRequest([
        ["title", "T"],
        ["tags", "only"],
        ["photos", textFile("x", "x.txt")],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      photoNames: ["x.txt"],
      tags: ["only"],
      title: "T",
    });
  });

  it("rejects the request when a required array field is absent", async () => {
    const dispatch = createDispatcher([entryOf(batch)], null);
    const response = await dispatch(
      batchRequest([
        ["title", "T"],
        ["photos", textFile("x", "x.txt")],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string; path: unknown[] }[] };
    expect(body.issues[0]).toMatchObject({ code: "required", path: ["body", "tags"] });
  });
});
