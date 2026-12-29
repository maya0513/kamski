import { describe, expect, it } from "vite-plus/test";
import { createApiClient, type ApiFetch } from "./client/api-client.ts";
import type { FormAttrs } from "./client/form.ts";

interface LooseFormClient {
  form(key: string): {
    attrs: FormAttrs | ((params: Record<string, unknown>) => FormAttrs);
    fields: Record<string, { errorFor: string; name: string }>;
  };
}

const okFetch: ApiFetch = async () => {
  await Promise.resolve();
  return Response.json({}, { status: 200 });
};

function makeFormClient(options?: { baseUrl?: string }): LooseFormClient {
  const client: unknown = createApiClient(
    [
      {
        bodyFields: { photo: { required: true }, tags: { array: true, required: true } },
        key: "POST /api/upload",
        method: "POST",
        multipart: true,
        path: "/api/upload",
      },
      {
        bodyFields: { email: { required: true }, password: { required: true } },
        key: "POST /api/login",
        method: "POST",
        path: "/api/login",
      },
      {
        bodyFields: { title: { required: true } },
        key: "POST /api/items/[id]/rename",
        method: "POST",
        path: "/api/items/[id]/rename",
      },
      {
        bodyFields: { title: { required: true } },
        key: "POST /api/files/[...path]/rename",
        method: "POST",
        multipart: true,
        path: "/api/files/[...path]/rename",
      },
    ],
    { fetch: okFetch, ...options },
  );
  return client as LooseFormClient;
}

describe("createApiClient form controls", () => {
  it("returns field bindings built from the route's declared body fields", () => {
    const controls = makeFormClient().form("POST /api/upload");
    expect(controls.fields).toEqual({
      photo: { errorFor: "photo", name: "photo", type: "text" },
      tags: { errorFor: "tags", name: "tags", type: "text" },
    });
  });

  it("derives post attrs pointing at the endpoint path", () => {
    expect(makeFormClient().form("POST /api/login").attrs).toEqual({
      action: "/api/login",
      method: "post",
    });
  });

  it("adds the multipart enctype only for a multipart declaration", () => {
    expect(makeFormClient().form("POST /api/upload").attrs).toEqual({
      action: "/api/upload",
      enctype: "multipart/form-data",
      method: "post",
    });
  });

  it("builds attrs from path params for an endpoint that declares them", () => {
    const { attrs } = makeFormClient().form("POST /api/items/[id]/rename");
    if (typeof attrs !== "function") {
      throw new TypeError("attrs must be a function for a params endpoint");
    }
    expect(attrs({ id: "a/b" })).toEqual({
      action: "/api/items/a%2Fb/rename",
      method: "post",
    });
    expect(() => attrs({})).toThrow('missing param "id" for /api/items/[id]/rename');
  });

  it("builds multipart attrs from rest params", () => {
    const { attrs } = makeFormClient().form("POST /api/files/[...path]/rename");
    if (typeof attrs !== "function") {
      throw new TypeError("attrs must be a function for a params endpoint");
    }
    expect(attrs({ path: ["a", "b c"] })).toEqual({
      action: "/api/files/a/b%20c/rename",
      enctype: "multipart/form-data",
      method: "post",
    });
  });

  it("prefixes the action with the client base URL", () => {
    const client = makeFormClient({ baseUrl: "https://api.example.com/" });
    expect(client.form("POST /api/login").attrs).toEqual({
      action: "https://api.example.com/api/login",
      method: "post",
    });
    const { attrs } = client.form("POST /api/items/[id]/rename");
    if (typeof attrs !== "function") {
      throw new TypeError("attrs must be a function for a params endpoint");
    }
    expect(attrs({ id: "x" }).action).toBe("https://api.example.com/api/items/x/rename");
  });

  it("throws for an unknown endpoint key", () => {
    expect(() => makeFormClient().form("POST /api/nope")).toThrow(
      'unknown endpoint key "POST /api/nope": declared endpoint keys are',
    );
  });

  it("throws for an endpoint whose body schema cannot be described", () => {
    const client: unknown = createApiClient(
      [{ formUnavailable: true, key: "POST /api/custom", method: "POST", path: "/api/custom" }],
      { fetch: okFetch },
    );
    expect(() => (client as LooseFormClient).form("POST /api/custom")).toThrow(
      "form controls are unavailable for POST /api/custom: the endpoint body schema cannot be described",
    );
  });
});
