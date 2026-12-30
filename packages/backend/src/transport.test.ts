import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  defineEndpoint,
  endpointDeclaration,
  generateOpenApi,
  multipart,
  noContent,
  raw,
  routeEntries,
  withResponse,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const NAVIGATION = {
  accept: "text/html,application/xhtml+xml",
  "content-type": "application/x-www-form-urlencoded",
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "same-origin",
};

function post(path: string, init: RequestInit): Request {
  return new Request(`http://localhost${path}`, { method: "POST", ...init });
}

describe("fetch-only state-changing endpoints", () => {
  it("rejects a native form submission before the handler with an HTML error", async () => {
    let calls = 0;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ text: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ text: v.string() }),
        path: "/echo",
      },
      (input) => {
        calls += 1;
        return { text: input.body.text };
      },
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const refused = await dispatch(post("/echo", { body: "text=hi", headers: NAVIGATION }));
    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toContain("text/html");
    expect(await refused.text()).toContain("requires JavaScript");
    expect(calls).toBe(0);
    const fetched = await dispatch(
      post("/echo", {
        body: JSON.stringify({ text: "hi" }),
        headers: { "content-type": "application/json", "x-kamski-transport": "fetch" },
      }),
    );
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual({ text: "hi" });
    expect(calls).toBe(1);
    expect(endpoint.transport).toEqual(["fetch"]);
    expect(endpointDeclaration(endpoint).transport).toEqual(["fetch"]);
    expect(endpointDeclaration(endpoint).formResponse).toBeNull();
  });
  it("distinguishes an API client multipart fetch from a native multipart form", async () => {
    let calls = 0;
    const body = multipart(v.object({ title: v.string() }));
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body },
        invalidates: [],
        method: "POST",
        output: v.object({ title: v.string() }),
        path: "/upload",
      },
      (input) => {
        calls += 1;
        return { title: input.body.title };
      },
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const native = new FormData();
    native.set("title", "native");
    const refused = await dispatch(
      post("/upload", {
        body: native,
        headers: {
          accept: "text/html",
          "sec-fetch-dest": "document",
          "sec-fetch-mode": "navigate",
        },
      }),
    );
    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toContain("text/html");
    expect(calls).toBe(0);
    const fetched = new FormData();
    fetched.set("title", "fetched");
    const accepted = await dispatch(
      post("/upload", {
        body: fetched,
        headers: { "sec-fetch-mode": "cors", "x-kamski-transport": "fetch" },
      }),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ title: "fetched" });
    const external = new FormData();
    external.set("title", "external");
    const externalResponse = await dispatch(post("/upload", { body: external }));
    expect(externalResponse.status).toBe(200);
    expect(calls).toBe(2);
  });
  it("rejects navigation on every state-changing method and serves document GET", async () => {
    const refusals = await Promise.all(
      (["DELETE", "PATCH", "PUT"] as const).map(async (method) => {
        const endpoint = defineEndpoint(
          {
            auth: "public",
            invalidates: [],
            method,
            output: v.object({ ok: v.boolean() }),
            path: "/thing",
          },
          () => ({ ok: true }),
        );
        const dispatch = createDispatcher([entryOf(endpoint)], {});
        return dispatch(new Request("http://localhost/thing", { headers: NAVIGATION, method }));
      }),
    );
    for (const refused of refusals) {
      expect(refused.status).toBe(403);
      expect(refused.headers.get("content-type")).toContain("text/html");
    }
    const get = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/thing" },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(get)], {});
    const served = await dispatch(new Request("http://localhost/thing", { headers: NAVIGATION }));
    expect(served.status).toBe(200);
  });
  it("classifies an older browser form by content type and accept", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ text: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/legacy",
      },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const refused = await dispatch(
      post("/legacy", {
        body: "text=hi",
        headers: { accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      }),
    );
    expect(refused.status).toBe(403);
    const fetched = await dispatch(
      post("/legacy", {
        body: "text=hi",
        headers: {
          accept: "text/html",
          "content-type": "application/x-www-form-urlencoded",
          "x-kamski-transport": "fetch",
        },
      }),
    );
    expect(fetched.status).toBe(415);
  });
});
function guestbook(calls: { count: number }) {
  const tag = v.array(v.string());
  const body = v.object({ count: v.coerce.number(), name: v.string(), tag });
  const params = v.object({ id: v.string() });
  return defineEndpoint(
    {
      auth: "public",
      formResponse: { redirect: "/guestbook/[id]/thanks" },
      input: { body, params },
      invalidates: [],
      method: "POST",
      output: v.object({ name: v.string() }),
      path: "/guestbook/[id]",
      transport: ["fetch", "form"],
    },
    (input) => {
      calls.count += 1;
      return withResponse({ name: input.body.name }, { setCookie: "seen=1; Path=/; HttpOnly" });
    },
  );
}

describe("form transport endpoints", () => {
  it("accepts a native form, coerces fields, and redirects with cookies kept", async () => {
    const calls = { count: 0 };
    const endpoint = guestbook(calls);
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const response = await dispatch(
      post("/guestbook/a%20b", {
        body: "name=maya&count=3&tag=x&tag=y",
        headers: NAVIGATION,
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/guestbook/a%20b/thanks");
    expect(response.headers.getSetCookie()).toEqual(["seen=1; Path=/; HttpOnly"]);
    expect(calls.count).toBe(1);
    const fetched = await dispatch(
      post("/guestbook/1", {
        body: JSON.stringify({ count: "1", name: "maya", tag: [] }),
        headers: { "content-type": "application/json", "x-kamski-transport": "fetch" },
      }),
    );
    expect(fetched.status).toBe(200);
    expect(await fetched.json()).toEqual({ name: "maya" });
  });
  it("answers a declared page and turns validation failure into an HTML error", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { page: "<!doctype html><title>Done</title><p>Done</p>" },
        input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
        invalidates: [],
        method: "POST",
        output: noContent(),
        path: "/join",
        transport: ["form"],
      },
      () => undefined,
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const page = await dispatch(post("/join", { body: "name=maya", headers: NAVIGATION }));
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("<p>Done</p>");
    const invalid = await dispatch(post("/join", { body: "name=", headers: NAVIGATION }));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("content-type")).toContain("text/html");
    expect(await invalid.text()).toContain("not accepted");
  });
  it("rejects fetch on a form-only endpoint with a JSON issue before the handler", async () => {
    let calls = 0;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/only-form",
        transport: ["form"],
      },
      () => {
        calls += 1;
        return { ok: true };
      },
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const refused = await dispatch(
      post("/only-form", {
        body: JSON.stringify({ name: "maya" }),
        headers: { "content-type": "application/json", "x-kamski-transport": "fetch" },
      }),
    );
    expect(refused.status).toBe(403);
    const body = (await refused.json()) as {
      error: string;
      issues: { code: string; message: string; path: unknown[] }[];
    };
    expect(body.error).toBe("transport_not_accepted");
    expect(body.issues[0]?.code).toBe("transport_not_accepted");
    expect(body.issues[0]?.message).toContain("native form");
    expect(calls).toBe(0);
  });
  it("accepts multipart and urlencoded native forms for a multipart body", async () => {
    const body = multipart(v.object({ title: v.string() }));
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        input: { body },
        invalidates: [],
        method: "POST",
        output: v.object({ title: v.string() }),
        path: "/photo",
        transport: ["fetch", "form"],
      },
      (input) => ({ title: input.body.title }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const data = new FormData();
    data.set("title", "sea");
    const multipartResponse = await dispatch(
      post("/photo", {
        body: data,
        headers: { accept: "text/html", "sec-fetch-mode": "navigate" },
      }),
    );
    expect(multipartResponse.status).toBe(303);
    const urlencoded = await dispatch(post("/photo", { body: "title=sea", headers: NAVIGATION }));
    expect(urlencoded.status).toBe(303);
  });
});

describe("form transport handler answers", () => {
  it("keeps a handler document response and reports handler failure as HTML", async () => {
    const rawEndpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        invalidates: [],
        method: "POST",
        output: raw("text/html"),
        path: "/raw-form",
        transport: ["fetch", "form"],
      },
      () =>
        new Response("<!doctype html><p>own</p>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    const dispatch = createDispatcher([entryOf(rawEndpoint)], {});
    const own = await dispatch(post("/raw-form", { body: "", headers: NAVIGATION }));
    expect(own.status).toBe(200);
    expect(await own.text()).toContain("<p>own</p>");
    const failing = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/failing",
        transport: ["fetch", "form"],
      },
      () => {
        throw new Error("boom");
      },
    );
    const failingDispatch = createDispatcher([entryOf(failing)], {});
    const failed = await failingDispatch(post("/failing", { body: "", headers: NAVIGATION }));
    expect(failed.status).toBe(500);
    expect(failed.headers.get("content-type")).toContain("text/html");
  });
});

describe("transport inventory", () => {
  it("inventories transport in declarations and OpenAPI", () => {
    const calls = { count: 0 };
    const endpoint = guestbook(calls);
    expect(endpointDeclaration(endpoint).transport).toEqual(["fetch", "form"]);
    expect(endpointDeclaration(endpoint).formResponse).toEqual({
      redirect: "/guestbook/[id]/thanks",
    });
    const document = generateOpenApi(routeEntries([endpoint]), {
      title: "t",
      version: "1",
    }) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    expect(document.paths["/guestbook/{id}"]?.post).toMatchObject({
      "x-kamski-form-response": { redirect: "/guestbook/[id]/thanks" },
      "x-kamski-transport": ["fetch", "form"],
    });
    const operation = document.paths["/guestbook/{id}"]?.post;
    const requestBody = operation?.requestBody as { content: Record<string, unknown> };
    expect(Object.keys(requestBody.content).toSorted()).toEqual([
      "application/json",
      "application/x-www-form-urlencoded",
      "multipart/form-data",
    ]);
  });
});
