import { describe, expect, it } from "vite-plus/test";
import {
  contentSizeNotes,
  SERVER_BUNDLE_WARN_BYTES,
  SERVER_CONTENT_WARN_BYTES,
  serverBundleSizeNotes,
} from "./build/size-warnings.ts";

describe("content size warnings", () => {
  it("stays silent at and under the threshold, counting server collections only", () => {
    expect(contentSizeNotes([])).toEqual([]);
    expect(
      contentSizeNotes([
        { bytes: SERVER_CONTENT_WARN_BYTES, entries: 10, name: "posts", runtime: "server" },
        { bytes: SERVER_CONTENT_WARN_BYTES * 4, entries: 40, name: "guides", runtime: "build" },
      ]),
    ).toEqual([]);
  });

  it("names the total and the largest server collection over the threshold", () => {
    const notes = contentSizeNotes([
      { bytes: SERVER_CONTENT_WARN_BYTES, entries: 100, name: "posts", runtime: "server" },
      { bytes: 1000, entries: 5, name: "authors", runtime: "server" },
      { bytes: SERVER_CONTENT_WARN_BYTES * 2, entries: 9, name: "guides", runtime: "build" },
    ]);
    expect(notes).toEqual([
      `kamski size: collections declared runtime: "server" embed ${SERVER_CONTENT_WARN_BYTES + 1000} bytes of content in the server bundle, over the ${SERVER_CONTENT_WARN_BYTES}-byte warning threshold (largest: "posts" at ${SERVER_CONTENT_WARN_BYTES} bytes across 100 entries): declare runtime: "build" for collections only static pages, feeds, the sitemap or OG images read, so their entries stay out of the server bundle`,
    ]);
  });
});

describe("server bundle size warnings", () => {
  it("stays silent for missing and small bundles", () => {
    expect(serverBundleSizeNotes({ serverBytes: null, workersBytes: null })).toEqual([]);
    expect(
      serverBundleSizeNotes({
        serverBytes: SERVER_BUNDLE_WARN_BYTES,
        workersBytes: SERVER_BUNDLE_WARN_BYTES,
      }),
    ).toEqual([]);
  });

  it("warns for the server and workers bundles over the threshold", () => {
    const notes = serverBundleSizeNotes({
      serverBytes: SERVER_BUNDLE_WARN_BYTES + 1,
      workersBytes: SERVER_BUNDLE_WARN_BYTES + 2,
    });
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain(`the server bundle is ${SERVER_BUNDLE_WARN_BYTES + 1} bytes`);
    expect(notes[1]).toContain(
      `the workers server bundle is ${SERVER_BUNDLE_WARN_BYTES + 2} bytes`,
    );
    expect(notes[0]).toContain("kamski analyze reports the client, server and content sizes");
  });
});
