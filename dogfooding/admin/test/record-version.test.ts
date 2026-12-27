import { describe, expect, it } from "vitest";
import { createClient } from "#kamski/client";
import { call, directSession, makeApp, type TestApp } from "./test-helpers.ts";

const replacement = {
  owner: "Robin Chen",
  status: "paused",
  summary: "Replaced summary.",
  title: "Access review, revised",
};

async function etagOf(app: TestApp, id: string): Promise<string> {
  const response = await call(app, "GET", `/api/records/${id}`);
  expect(response.status).toBe(200);
  const etag = response.headers.get("etag");
  expect(etag).toBeTruthy();
  return etag as string;
}

describe("record version and entity tag", () => {
  it("serves the version in the body and as a strong entity tag", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/records/record-1");
    expect(response.headers.get("etag")).toBe('"record-1-v1"');
    expect(await response.json()).toMatchObject({ id: "record-1", version: 1 });
    const list = await call(app, "GET", "/api/records?perPage=1");
    const body = (await list.json()) as { items: { version: number }[] };
    expect(body.items[0]?.version).toBe(1);
  });
});

describe("PUT /api/records/[id]", () => {
  it("replaces the record and bumps the version when If-Match matches", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const etag = await etagOf(app, "record-1");
    const response = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": etag },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe('"record-1-v2"');
    expect(await response.json()).toMatchObject({ ...replacement, id: "record-1", version: 2 });
    expect(app.ctx.auditLog.at(-1)).toMatchObject({
      action: "record.replace",
      detail: "v1 -> v2",
      target: "record-1",
    });
  });

  it("answers 428 without If-Match and 412 with a stale or malformed tag", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const missing = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(missing.status).toBe(428);
    expect(missing.headers.get("etag")).toBe('"record-1-v1"');
    expect(await missing.json()).toEqual({ currentVersion: 1, error: "if_match_required" });
    for (const ifMatch of ['"record-1-v99"', "not-a-tag", 'W/"record-1-v1"']) {
      const stale = await call(app, "PUT", "/api/records/record-1", {
        body: replacement,
        cookie: member.cookie,
        csrf: member.csrf,
        headers: { "if-match": ifMatch },
      });
      expect(stale.status).toBe(412);
      expect(stale.headers.get("etag")).toBe('"record-1-v1"');
      expect(await stale.json()).toEqual({ currentVersion: 1, error: "version_conflict" });
    }
    expect(app.ctx.records.find((record) => record.id === "record-1")?.version).toBe(1);
  });

  it("accepts a tag list and the star form", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const listed = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": '"record-1-v99", "record-1-v1"' },
    });
    expect(listed.status).toBe(200);
    const starred = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": "*" },
    });
    expect(starred.status).toBe(200);
    expect(await starred.json()).toMatchObject({ version: 3 });
  });

  it("answers 404 before the precondition and rejects anonymous and viewer writes", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const missing = await call(app, "PUT", "/api/records/record-9999", {
      body: replacement,
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(missing.status).toBe(404);
    const anonymous = await call(app, "PUT", "/api/records/record-1", { body: replacement });
    expect(anonymous.status).toBe(401);
    const viewer = await directSession(app, "viewer@console.example");
    const forbidden = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: viewer.cookie,
      csrf: viewer.csrf,
      headers: { "if-match": '"record-1-v1"' },
    });
    expect(forbidden.status).toBe(403);
    const noCsrf = await call(app, "PUT", "/api/records/record-1", {
      body: replacement,
      cookie: member.cookie,
      headers: { "if-match": '"record-1-v1"' },
    });
    expect(noCsrf.status).toBe(403);
  });
});

describe("PATCH /api/records/[id]", () => {
  it("updates only the supplied fields and bumps the version", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const response = await call(app, "PATCH", "/api/records/record-2", {
      body: { title: "Dashboard inventory, revised" },
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": '"record-2-v1"' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe('"record-2-v2"');
    expect(await response.json()).toMatchObject({
      owner: "Jamie Park",
      status: "active",
      title: "Dashboard inventory, revised",
      version: 2,
    });
    const second = await call(app, "PATCH", "/api/records/record-2", {
      body: { owner: "Alex Morgan", status: "archived", summary: "New summary." },
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": '"record-2-v2"' },
    });
    expect(await second.json()).toMatchObject({
      owner: "Alex Morgan",
      status: "archived",
      summary: "New summary.",
      version: 3,
    });
    expect(app.ctx.auditLog.at(-1)).toMatchObject({ action: "record.update", detail: "v2 -> v3" });
  });

  it("rejects an empty patch, a missing tag, and an unknown record", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const empty = await call(app, "PATCH", "/api/records/record-2", {
      body: {},
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": '"record-2-v1"' },
    });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ error: "empty_patch" });
    const missingTag = await call(app, "PATCH", "/api/records/record-2", {
      body: { title: "No tag" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(missingTag.status).toBe(428);
    const unknown = await call(app, "PATCH", "/api/records/record-9999", {
      body: { title: "No record" },
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": "*" },
    });
    expect(unknown.status).toBe(404);
  });
});

describe("DELETE /api/records/[id]", () => {
  it("deletes for an admin with a matching tag and answers 404 afterwards", async () => {
    const app = makeApp();
    const admin = await directSession(app, "admin@console.example");
    const response = await call(app, "DELETE", "/api/records/record-3", {
      cookie: admin.cookie,
      csrf: admin.csrf,
      headers: { "if-match": '"record-3-v1"' },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("etag")).toBe('"record-3-v1"');
    expect(await response.text()).toBe("");
    expect(app.ctx.records.some((record) => record.id === "record-3")).toBe(false);
    expect(app.ctx.auditLog.at(-1)).toMatchObject({
      action: "record.delete",
      detail: "deleted at v1",
    });
    expect((await call(app, "GET", "/api/records/record-3")).status).toBe(404);
    const again = await call(app, "DELETE", "/api/records/record-3", {
      cookie: admin.cookie,
      csrf: admin.csrf,
      headers: { "if-match": "*" },
    });
    expect(again.status).toBe(404);
  });

  it("keeps deletion admin-only and precondition-guarded", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const forbidden = await call(app, "DELETE", "/api/records/record-3", {
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": '"record-3-v1"' },
    });
    expect(forbidden.status).toBe(403);
    const admin = await directSession(app, "admin@console.example");
    const missingTag = await call(app, "DELETE", "/api/records/record-3", {
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(missingTag.status).toBe(428);
    const stale = await call(app, "DELETE", "/api/records/record-3", {
      cookie: admin.cookie,
      csrf: admin.csrf,
      headers: { "if-match": '"record-3-v99"' },
    });
    expect(stale.status).toBe(412);
    expect(app.ctx.records.some((record) => record.id === "record-3")).toBe(true);
  });
});

describe("version bumps across write paths", () => {
  it("a status change invalidates the previous entity tag", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const etag = await etagOf(app, "record-4");
    const changed = await call(app, "POST", "/api/records/record-4/status", {
      body: { status: "archived" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(changed.headers.get("etag")).toBe('"record-4-v2"');
    const stale = await call(app, "PATCH", "/api/records/record-4", {
      body: { title: "Stale write" },
      cookie: member.cookie,
      csrf: member.csrf,
      headers: { "if-match": etag },
    });
    expect(stale.status).toBe(412);
    expect(await stale.json()).toEqual({ currentVersion: 2, error: "version_conflict" });
  });

  it("the generated client carries the entity tag in typed headers", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const client = createClient({
      baseUrl: "http://localhost",
      fetch: async (url, init) => app.dispatch(new Request(url, init)),
      headers: { cookie: member.cookie, "x-csrf-token": member.csrf },
    });
    const detail = await client.request("GET /api/records/[id]", {
      params: { id: "record-5" },
    });
    expect(detail.headers.etag).toBe('"record-5-v1"');
    const updated = await client.request("PATCH /api/records/[id]", {
      body: { title: "Written through the generated client" },
      headers: { "if-match": detail.headers.etag },
      params: { id: "record-5" },
    });
    expect(updated.body).toMatchObject({ id: "record-5", version: 2 });
    expect(updated.headers.etag).toBe('"record-5-v2"');
    const stale: unknown = await client
      .request("PATCH /api/records/[id]", {
        body: { title: "Stale write through the generated client" },
        headers: { "if-match": detail.headers.etag },
        params: { id: "record-5" },
      })
      .then(
        () => null,
        (error: unknown) => error,
      );
    if (!client.isDeclaredError("PATCH /api/records/[id]", stale) || stale.status !== 412) {
      throw new Error("expected a declared 412 version conflict");
    }
    expect(stale.headers.etag).toBe('"record-5-v2"');
    expect(stale.body).toEqual({ currentVersion: 2, error: "version_conflict" });
    await expect(
      client.request("DELETE /api/records/[id]", {
        headers: { "if-match": updated.headers.etag },
        params: { id: "record-5" },
      }),
    ).rejects.toMatchObject({ status: 403 });
    const admin = await directSession(app, "admin@console.example");
    const adminClient = createClient({
      baseUrl: "http://localhost",
      fetch: async (url, init) => app.dispatch(new Request(url, init)),
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
    });
    const deleted = await adminClient.request("DELETE /api/records/[id]", {
      headers: { "if-match": stale.headers.etag },
      params: { id: "record-5" },
    });
    expect(deleted.body).toBeUndefined();
    expect(deleted.headers.etag).toBe('"record-5-v2"');
    expect(app.ctx.records.some((record) => record.id === "record-5")).toBe(false);
  });
});
