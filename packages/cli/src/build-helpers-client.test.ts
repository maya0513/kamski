import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { openapiArg, writeOpenApiDocument } from "./build/build-helpers.ts";
import {
  assertDiscoveryModule,
  checkClientFreshness,
  expectedClientSource,
  generateClientModuleEarly,
} from "./build/client-module.ts";
import { resolveConfig } from "@kamski-js/frontend/internal";

describe("generateClientModuleEarly", () => {
  it("does not build a discovery bundle when the app has no endpoints", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-client-"));
    let built = false;
    await generateClientModuleEarly({
      buildBundle: async () => {
        built = true;
        await Promise.resolve();
      },
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      workDir,
    });
    expect(built).toBe(false);
    expect(existsSync(join(workDir, "client.ts"))).toBe(false);
  });
});

describe("openapiArg", () => {
  it("is null without the openapi setting and carries title and version with it", () => {
    expect(openapiArg(resolveConfig())).toBeNull();
    expect(openapiArg(resolveConfig({ openapi: { title: "API", version: "2" } }))).toEqual({
      title: "API",
      version: "2",
    });
  });
});

describe("writeOpenApiDocument", () => {
  it("writes the document to the default file name and records it", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["openapi.json"]);
    expect(notes).toEqual([]);
    expect(await readFile(join(root, "openapi.json"), "utf8")).toBe('{\n  "openapi": "3.1.0"\n}\n');
  });

  it("honors an explicit file name", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: "spec.json",
      notes: [],
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual(["spec.json"]);
  });

  it("leaves a note instead of a file when there is no document", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-openapi-"));
    const notes: string[] = [];
    const written: string[] = [];
    await writeOpenApiDocument({
      document: null,
      file: undefined,
      notes,
      outDir: root,
      root,
      written,
    });
    expect(written).toEqual([]);
    expect(notes).toEqual(["openapi output was skipped: the app has no endpoints"]);
  });
});

describe("assertDiscoveryModule", () => {
  it("accepts a discovery module with well-formed entries", () => {
    const mod = {
      endpointList: [
        {
          csrfCookieName: null,
          file: "a.ts",
          method: "GET",
          idempotent: false,
          multipart: false,
          path: "/a",
          socket: false,
          sse: true,
          undescribedBody: false,
          webhook: false,
          cors: null,
          errorStatuses: [],
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
        },
      ],
    };
    expect(assertDiscoveryModule(mod)).toBe(mod);
    expect(assertDiscoveryModule({ endpointList: [] }).endpointList).toEqual([]);
    const named = { endpointList: [{ ...mod.endpointList[0], csrfCookieName: "kamski_csrf" }] };
    expect(assertDiscoveryModule(named)).toBe(named);
  });

  it("rejects non-object modules and missing or non-array endpoint lists", () => {
    for (const bad of [null, "x"]) {
      expect(() => assertDiscoveryModule(bad)).toThrow(
        "kamski endpoint discovery must produce a module object",
      );
    }
    for (const bad of [{}, { endpointList: {} }]) {
      expect(() => assertDiscoveryModule(bad)).toThrow(
        "kamski endpoint discovery must produce an endpoint list",
      );
    }
  });

  it("rejects entries with malformed fields", () => {
    const entry = {
      csrfCookieName: null,
      file: "a.ts",
      method: "GET",
      idempotent: false,
      multipart: false,
      path: "/a",
      socket: false,
      sse: false,
      undescribedBody: false,
      webhook: false,
      cors: null,
      errorStatuses: [],
      rawErrorStatuses: [],
      errorHeaders: {},
      noContent: false,
      responseHeaders: [],
    };
    for (const bad of [
      null,
      { ...entry, file: 1 },
      { ...entry, method: 2 },
      { ...entry, path: 3 },
      { ...entry, multipart: "no" },
      { ...entry, idempotent: "no" },
      { ...entry, webhook: "no" },
      { ...entry, cors: "no" },
      { ...entry, cors: { credentials: "yes" } },
      { ...entry, sse: "no" },
      { ...entry, undescribedBody: "no" },
      { ...entry, errorStatuses: "no" },
      { ...entry, errorStatuses: [401, "x"] },
      { ...entry, rawErrorStatuses: null },
      { ...entry, noContent: "no" },
      { ...entry, responseHeaders: "no" },
      { ...entry, responseHeaders: [{ name: 1, required: true }] },
      { ...entry, responseHeaders: [{ name: "etag", required: "yes" }] },
      { ...entry, responseHeaders: [null] },
      { ...entry, errorHeaders: [] },
      { ...entry, errorHeaders: null },
      { ...entry, errorHeaders: { 412: "no" } },
      { ...entry, csrfCookieName: 42 },
    ]) {
      expect(() => assertDiscoveryModule({ endpointList: [bad] })).toThrow(
        "kamski endpoint discovery entries must carry key, method, and path strings",
      );
    }
  });
});

describe("checkClientFreshness", () => {
  const endpointList = [
    {
      csrfCookieName: null,
      file: "health.ts",
      method: "GET",
      idempotent: false,
      multipart: false,
      path: "/api/health",
      socket: false,
      sse: false,
      undescribedBody: false,
      webhook: false,
      cors: null,
      errorStatuses: [],
      rawErrorStatuses: [],
      errorHeaders: {},
      noContent: false,
      responseHeaders: [],
    },
  ];

  async function fakeBundle(_entry: string, outDir: string): Promise<void> {
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "entry-discovery.js"),
      `export const endpointList = ${JSON.stringify(endpointList)};\n`,
    );
  }

  it("reports fresh when the client matches the declarations", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-check-"));
    const clientFile = join(workDir, "client.ts");
    await writeFile(clientFile, expectedClientSource(endpointList, "/app/endpoints"));
    const result = await checkClientFreshness({
      buildBundle: fakeBundle,
      clientFile,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      workDir,
    });
    expect(result).toEqual({ fresh: true, message: "generated client is fresh" });
  });

  it("reports stale when the client differs or is missing, without writing it", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-check-"));
    const clientFile = join(workDir, "client.ts");
    const missing = await checkClientFreshness({
      buildBundle: fakeBundle,
      clientFile,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      workDir,
    });
    expect(missing.fresh).toBe(false);
    expect(missing.message).toContain("is missing");
    expect(existsSync(clientFile)).toBe(false);
    await writeFile(clientFile, "// stale\n");
    const stale = await checkClientFreshness({
      buildBundle: fakeBundle,
      clientFile,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: ["health.ts"],
      workDir,
    });
    expect(stale.fresh).toBe(false);
    expect(stale.message).toContain("does not match the endpoint declarations");
    expect(await readFile(clientFile, "utf8")).toBe("// stale\n");
  });

  it("handles apps without endpoints", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-check-"));
    const clientFile = join(workDir, "client.ts");
    const fresh = await checkClientFreshness({
      buildBundle: fakeBundle,
      clientFile,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      workDir,
    });
    expect(fresh.fresh).toBe(true);
    await writeFile(clientFile, "// leftover\n");
    const stale = await checkClientFreshness({
      buildBundle: fakeBundle,
      clientFile,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      workDir,
    });
    expect(stale.fresh).toBe(false);
    expect(stale.message).toContain("declares no endpoints");
  });
});

describe("expectedClientSource idempotency", () => {
  it("marks idempotent endpoints in the generated route data", () => {
    const source = expectedClientSource(
      [
        {
          csrfCookieName: null,
          errorStatuses: [400, 409, 422],
          file: "checkout.ts",
          idempotent: true,
          method: "POST",
          multipart: false,
          path: "/api/orders",
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
          cors: null,
        },
        {
          csrfCookieName: null,
          errorStatuses: [],
          file: "health.ts",
          idempotent: false,
          method: "GET",
          multipart: false,
          path: "/api/health",
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
          cors: null,
        },
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "POST /api/orders", method: "POST", path: "/api/orders", idempotency: true, errorStatuses: [400,409,422] }',
    );
    expect(source).toContain('{ key: "GET /api/health", method: "GET", path: "/api/health" }');
  });
});

describe("expectedClientSource webhook", () => {
  it("marks signed webhook endpoints in the generated route data", () => {
    const source = expectedClientSource(
      [
        {
          csrfCookieName: null,
          errorStatuses: [],
          file: "payment-webhook.ts",
          idempotent: false,
          method: "POST",
          multipart: false,
          path: "/api/webhooks/payment",
          rawErrorStatuses: [],
          errorHeaders: {},
          noContent: false,
          responseHeaders: [],
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: true,
          cors: null,
        },
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "POST /api/webhooks/payment", method: "POST", path: "/api/webhooks/payment", webhook: true }',
    );
  });
});

describe("expectedClientSource cors", () => {
  it("carries the credentials mode, no-content mark, and declared headers", () => {
    const source = expectedClientSource(
      [
        {
          cors: { credentials: true },
          csrfCookieName: null,
          errorHeaders: { 412: [{ name: "etag", required: true }] },
          errorStatuses: [412],
          file: "me.ts",
          idempotent: false,
          method: "DELETE",
          multipart: false,
          noContent: true,
          path: "/api/me",
          rawErrorStatuses: [],
          responseHeaders: [{ name: "etag", required: true }],
          socket: false,
          sse: false,
          undescribedBody: false,
          webhook: false,
        },
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "DELETE /api/me", method: "DELETE", path: "/api/me", cors: { credentials: true }, noContent: true, errorStatuses: [412], responseHeaders: [{"name":"etag","required":true}], errorHeaders: {"412":[{"name":"etag","required":true}]} },',
    );
  });
});
