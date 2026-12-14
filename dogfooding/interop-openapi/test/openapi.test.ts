import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeOpenApi } from "../src/generate.ts";
import { openApiDocument } from "../src/generate.ts";
import type {
  CreateBodyMatches,
  CreateOutputMatches,
  CreateResponseStatuses,
  CsrfHeaderMatches,
  DetailOutputMatches,
  DetailParamsMatch,
  HealthOutputMatches,
  ListOutputMatches,
  ListQueryMatches,
  LoginBodyMatches,
  LoginOutputMatches,
  MeOutputMatches,
  NotFoundErrorMatches,
  ValidationErrorMatches,
} from "./type-assertions.ts";

type TypeAssertions = [
  CreateBodyMatches,
  CreateOutputMatches,
  CreateResponseStatuses,
  CsrfHeaderMatches,
  DetailOutputMatches,
  DetailParamsMatch,
  HealthOutputMatches,
  ListOutputMatches,
  ListQueryMatches,
  LoginBodyMatches,
  LoginOutputMatches,
  MeOutputMatches,
  NotFoundErrorMatches,
  ValidationErrorMatches,
];

const typeAssertions: TypeAssertions = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];

interface Operation {
  parameters?: { in: string; name: string; required: boolean; schema: Record<string, unknown> }[];
  responses: Record<string, unknown>;
  security?: Record<string, string[]>[];
}

interface Document {
  components: { securitySchemes: Record<string, unknown> };
  info: { title: string; version: string };
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
}

function document(): Document {
  return openApiDocument() as unknown as Document;
}

describe("generated OpenAPI document", () => {
  it("carries the declaration-derived type assertions", () => {
    expect(typeAssertions).toHaveLength(14);
    expect(typeAssertions.every((entry) => entry)).toBe(true);
  });

  it("describes every endpoint with its error responses", () => {
    const doc = document();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toEqual({ title: "Reading List API", version: "0.1.0" });
    expect(Object.keys(doc.paths).sort()).toEqual([
      "/api/books",
      "/api/books/{slug}",
      "/api/health",
      "/api/login",
      "/api/me",
    ]);
    expect(Object.keys(doc.paths["/api/books"]?.post?.responses ?? {}).sort()).toEqual([
      "201",
      "400",
      "401",
      "403",
      "404",
      "413",
      "415",
      "500",
    ]);
    expect(Object.keys(doc.paths["/api/health"]?.get?.responses ?? {}).sort()).toEqual([
      "200",
      "404",
      "500",
    ]);
  });

  it("reflects the session cookie scheme and the CSRF header", () => {
    const doc = document();
    expect(doc.components.securitySchemes).toEqual({
      sessionCookie: { in: "cookie", name: "openapi_session", type: "apiKey" },
    });
    expect(doc.paths["/api/books"]?.post?.security).toEqual([{ sessionCookie: [] }]);
    expect(doc.paths["/api/me"]?.get?.security).toEqual([{ sessionCookie: [] }]);
    expect(doc.paths["/api/books"]?.post?.parameters).toEqual([
      { in: "header", name: "x-csrf-token", required: true, schema: { type: "string" } },
    ]);
  });

  it("describes coerced query values with their logical types and constraints", () => {
    const doc = document();
    const parameters = doc.paths["/api/books"]?.get?.parameters ?? [];
    const byName = new Map(parameters.map((parameter) => [parameter.name, parameter]));
    expect(byName.get("finished")?.schema).toEqual({ type: "boolean" });
    expect(byName.get("minPages")?.schema).toEqual({ minimum: 0, type: "integer" });
    expect(byName.get("tags")?.schema).toEqual({ items: { type: "string" }, type: "array" });
  });

  it("writes the document as JSON", () => {
    const path = join(mkdtempSync(join(tmpdir(), "interop-openapi-")), "openapi.json");
    writeOpenApi(path);
    const written = JSON.parse(readFileSync(path, "utf8")) as Document;
    expect(written.info.title).toBe("Reading List API");
  });
});
