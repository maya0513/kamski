import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { EndpointDeclarationData } from "@kamski-js/backend";
import { openapiArg, writeOpenApiDocument } from "./build/build-helpers.ts";
import {
  assertDiscoveryModule,
  checkClientFreshness,
  expectedClientSource,
  generateClientModuleEarly,
  type DiscoveryEndpoint,
} from "./build/client-module.ts";
import { resolveConfig } from "@kamski-js/frontend/internal";

function declaration(overrides: Partial<EndpointDeclarationData> = {}): EndpointDeclarationData {
  return {
    auth: { kind: "public" },
    body: { description: null, kind: "none" },
    cors: null,
    errors: [],
    idempotency: null,
    input: { headers: null, params: null, query: null },
    invalidates: { kind: "none", templates: [] },
    method: "GET",
    output: { description: null, kind: "json" },
    path: "/a",
    rateLimits: [],
    responseHeaders: {},
    status: 200,
    formResponse: null,
    transport: ["fetch"],
    webhook: null,
    ...overrides,
  };
}

function discovery(
  file: string,
  overrides: Partial<EndpointDeclarationData> = {},
): DiscoveryEndpoint {
  return { csrfCookieName: null, declaration: declaration(overrides), file };
}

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
  it("accepts a discovery module carrying endpoint declarations", () => {
    const mod = {
      endpointList: [discovery("a.ts", { output: { kind: "sse" } })],
    };
    expect(assertDiscoveryModule(mod)).toBe(mod);
    expect(assertDiscoveryModule({ endpointList: [] }).endpointList).toEqual([]);
    const named = {
      endpointList: [{ ...mod.endpointList[0], csrfCookieName: "kamski_csrf" }],
    };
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

  it("rejects entries whose declaration is malformed", () => {
    const entry = discovery("a.ts");
    const badDeclaration = (patch: Record<string, unknown>) => ({
      ...entry,
      declaration: { ...entry.declaration, ...patch },
    });
    for (const bad of [
      null,
      { ...entry, file: 1 },
      { ...entry, csrfCookieName: 42 },
      { ...entry, declaration: null },
      badDeclaration({ method: 2 }),
      badDeclaration({ path: 3 }),
      badDeclaration({ body: null }),
      badDeclaration({ body: { description: null, kind: "xml" } }),
      badDeclaration({ output: null }),
      badDeclaration({ output: { kind: 1 } }),
      badDeclaration({ errors: "no" }),
      badDeclaration({ errors: [{ description: null, headers: null, status: "x" }] }),
      badDeclaration({ responseHeaders: [] }),
      badDeclaration({ responseHeaders: { etag: { required: "yes" } } }),
      badDeclaration({ cors: "no" }),
      badDeclaration({ cors: { credentials: "yes" } }),
      badDeclaration({ idempotency: "no" }),
      badDeclaration({ webhook: "no" }),
    ]) {
      expect(() => assertDiscoveryModule({ endpointList: [bad] })).toThrow(
        "kamski endpoint discovery entries must carry a file and an endpoint declaration",
      );
    }
  });
});

describe("checkClientFreshness", () => {
  const endpointList = [discovery("health.ts", { path: "/api/health" })];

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

describe("expectedClientSource from declarations", () => {
  it("marks idempotent endpoints in the generated route data", () => {
    const source = expectedClientSource(
      [
        discovery("checkout.ts", {
          errors: [400, 409, 422].map((status) => ({
            description: null,
            headers: null,
            status,
          })),
          idempotency: {
            maxStoredResponseBytes: 1024,
            principal: "custom",
            retainCompletedMs: 1000,
            retainPendingMs: 1000,
            store: { kind: "ctx" },
          },
          method: "POST",
          path: "/api/orders",
        }),
        discovery("health.ts", { path: "/api/health" }),
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "POST /api/orders", method: "POST", path: "/api/orders", idempotency: true, transport: ["fetch"], errorStatuses: [400,409,422] }',
    );
    expect(source).toContain(
      '{ key: "GET /api/health", method: "GET", path: "/api/health", transport: ["fetch"] }',
    );
  });

  it("marks signed webhook endpoints in the generated route data", () => {
    const source = expectedClientSource(
      [
        discovery("payment-webhook.ts", {
          method: "POST",
          path: "/api/webhooks/payment",
          webhook: {
            contentType: "application/json",
            signatureHeader: "x-signature",
            verify: "custom",
          },
        }),
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "POST /api/webhooks/payment", method: "POST", path: "/api/webhooks/payment", webhook: true, transport: ["fetch"] }',
    );
  });

  it("carries the credentials mode, no-content mark, and declared headers", () => {
    const source = expectedClientSource(
      [
        discovery("me.ts", {
          cors: {
            credentials: true,
            exposeHeaders: ["etag"],
            maxAge: null,
            origins: ["https://example.com"],
          },
          errors: [
            {
              description: null,
              headers: { etag: { required: true } },
              status: 412,
            },
          ],
          method: "DELETE",
          output: { kind: "no-content" },
          path: "/api/me",
          responseHeaders: { etag: { required: true } },
        }),
      ],
      "/app/endpoints",
    );
    expect(source).toContain(
      '{ key: "DELETE /api/me", method: "DELETE", path: "/api/me", cors: { credentials: true }, noContent: true, transport: ["fetch"], errorStatuses: [412], responseHeaders: [{"name":"etag","required":true}], errorHeaders: {"412":[{"name":"etag","required":true}]} },',
    );
  });
});
