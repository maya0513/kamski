// @vitest-environment happy-dom
import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  clearCsrfToken,
  createApiClient,
  createDeclaredApiError,
  navigate,
  readCsrfToken,
  useSignInForm,
} from "./client/server-client.ts";
import type { FormControls } from "./client/form.ts";
import * as clientEntry from "./client/client.ts";
import * as serverClientEntry from "./client/server-client.ts";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

interface LooseForm {
  attrs:
    | { action: string; enctype?: string | undefined; method: string }
    | ((params: Record<string, unknown>) => {
        action: string;
        enctype?: string | undefined;
        method: string;
      });
  bind(
    form: HTMLFormElement | null,
    options: { onError(error: unknown): void; onSubmit(values: unknown): void },
  ): () => void;
  fields: Record<string, { errorFor: string; kind?: string; name: string }>;
}

interface LooseClient {
  form(key: string): LooseForm;
  isDeclaredError(key: string, error: unknown): boolean;
  request(key: string): Promise<unknown>;
  socket(key: string, handlers: { onMessage(message: never): void }): unknown;
  subscribe(key: string, handlers: Record<string, never>): unknown;
}

function looseClient(): LooseClient {
  return createApiClient(routes);
}

const routes = [
  {
    bodyFields: {
      date: { format: "date" as const, kind: "string", required: true },
      email: { format: "email" as const, kind: "string", required: true },
      note: { required: false },
      password: { kind: "password" },
    },
    key: "POST /api/login",
    method: "POST",
    path: "/api/login",
  },
  {
    bodyFields: { photo: { kind: "file", required: true } },
    key: "POST /api/upload",
    method: "POST",
    multipart: true,
    path: "/api/upload",
  },
  {
    bodyFields: { title: { required: true } },
    key: "POST /api/items/[id]/rename",
    method: "POST",
    path: "/api/items/[id]/rename",
  },
  { formUnavailable: true, key: "POST /api/raw", method: "POST", path: "/api/raw" },
  { key: "GET /api/items", method: "GET", path: "/api/items" },
  { key: "POST /api/hook", method: "POST", path: "/api/hook", webhook: true },
];

describe("server client entry", () => {
  it("exports the same runtime names as the browser client entry", () => {
    expect(Object.keys(serverClientEntry).toSorted()).toEqual(Object.keys(clientEntry).toSorted());
  });

  it("provides form field bindings without the browser client", () => {
    const client = looseClient();
    const form = client.form("POST /api/login");
    expect(form.fields.email).toEqual({
      errorFor: "email",
      kind: "string",
      name: "email",
      type: "email",
    });
    expect(form.fields.date).toEqual({
      errorFor: "date",
      kind: "string",
      name: "date",
      type: "date",
    });
    expect(form.fields.note).toEqual({ errorFor: "note", name: "note", type: "text" });
    expect(form.fields.password).toEqual({
      errorFor: "password",
      kind: "password",
      name: "password",
      type: "text",
    });
    const cleanup = form.bind(null, {
      onError: vi.fn(),
      onSubmit: vi.fn(),
    });
    cleanup();
    expect(client.form("GET /api/items").fields).toEqual({});
  });

  it("renders the generated form attributes into server HTML", () => {
    const client = looseClient();
    const login = client.form("POST /api/login");
    if (typeof login.attrs === "function") {
      throw new TypeError("attrs must be plain attributes without params");
    }
    const loginHtml = renderToString(
      h("form", { ...login.attrs }, h("input", { name: "password" })),
    );
    expect(loginHtml).toBe(
      '<form action="/api/login" method="post"><input name="password"/></form>',
    );
    const upload = client.form("POST /api/upload");
    if (typeof upload.attrs === "function") {
      throw new TypeError("attrs must be plain attributes without params");
    }
    expect(renderToString(h("form", { ...upload.attrs }))).toBe(
      '<form action="/api/upload" enctype="multipart/form-data" method="post"></form>',
    );
    const rename = client.form("POST /api/items/[id]/rename");
    if (typeof rename.attrs !== "function") {
      throw new TypeError("attrs must be a function for a params endpoint");
    }
    const renameHtml = renderToString(h("form", { ...rename.attrs({ id: "a b" }) }));
    expect(renameHtml).toBe('<form action="/api/items/a%20b/rename" method="post"></form>');
  });

  it("keeps declared error narrowing and route checks", () => {
    const client = looseClient();
    const error = createDeclaredApiError("POST /api/login", 401, { error: "invalid" });
    expect(client.isDeclaredError("POST /api/login", error)).toBe(true);
    expect(client.isDeclaredError("GET /api/items", error)).toBe(false);
    expect(client.isDeclaredError("POST /api/login", new Error("x"))).toBe(false);
    expect(() => client.form("POST /api/raw")).toThrow("form controls are unavailable");
    expect(() => client.form("POST /api/hook")).toThrow("signed webhook endpoint");
    expect(() => client.form("POST /api/missing")).toThrow("unknown endpoint key");
    expect(() => client.isDeclaredError("POST /api/missing", error)).toThrow(
      "unknown endpoint key",
    );
    expect(() => createApiClient([...routes, ...routes.slice(0, 1)])).toThrow(
      "duplicate endpoint key",
    );
  });

  it("answers browser-only calls with a named error", async () => {
    const client = looseClient();
    await expect(client.request("GET /api/items")).rejects.toThrow(
      "client request is available in the browser and cannot run during server rendering",
    );
    expect(() => client.socket("GET /api/items", { onMessage: () => undefined })).toThrow(
      "client socket is available in the browser and cannot run during server rendering",
    );
    expect(() => client.subscribe("GET /api/items", {})).toThrow(
      "client subscribe is available in the browser and cannot run during server rendering",
    );
    expect(() => navigate()).toThrow(
      "navigate is available in the browser and cannot run during server rendering",
    );
    await expect(client.request("GET /api/missing")).rejects.toThrow(
      "client request is available in the browser and cannot run during server rendering",
    );
    expect(() => client.subscribe("GET /api/missing", {})).toThrow(
      "client subscribe is available in the browser and cannot run during server rendering",
    );
    expect(readCsrfToken()).toBeNull();
    clearCsrfToken();
  });

  it("renders the sign-in form state for server rendering", async () => {
    const client = looseClient();
    const form = client.form("POST /api/login") as unknown as FormControls<{
      email: string;
      password: string;
    }>;
    const holder: { signOut: (() => Promise<void>) | null } = { signOut: null };
    const container = document.createElement("div");
    document.body.append(container);
    render(
      h(() => {
        const state = useSignInForm(form, async () => ({ name: "Maya" }), {
          messages: { signedIn: () => "signed in" },
        });
        holder.signOut = async () => state.signOut();
        return h(
          "p",
          null,
          `${state.fields.email.name}:${state.message}:${String(state.signedIn)}:${String(state.signingOut)}:${state.attrs.method} ${state.attrs.action}`,
        );
      }, null),
      container,
    );
    expect(container.textContent).toContain("email::false:false:post /api/login");
    await expect(holder.signOut?.()).resolves.toBeUndefined();
  });
});
