import type { EndpointCallInput, EndpointCallOutput } from "@kamski-js/backend";
import type { paths } from "../generated/api.d.ts";
import type bookDetail from "../src/endpoints/book-detail.ts";
import type createBook from "../src/endpoints/create-book.ts";
import type health from "../src/endpoints/health.ts";
import type listBooks from "../src/endpoints/list-books.ts";
import type login from "../src/endpoints/login.ts";
import type me from "../src/endpoints/me.ts";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type Assert<T extends true> = T;

type Simplify<T> = { [K in keyof T]: T[K] };

type Json<T> = T extends { content: { "application/json": infer Body } } ? Body : never;

export type ListOutputMatches = Assert<
  Equal<
    Json<paths["/api/books"]["get"]["responses"][200]>,
    Simplify<EndpointCallOutput<typeof listBooks>>
  >
>;

export type DetailOutputMatches = Assert<
  Equal<
    Json<paths["/api/books/{slug}"]["get"]["responses"][200]>,
    Simplify<EndpointCallOutput<typeof bookDetail>>
  >
>;

export type CreateOutputMatches = Assert<
  Equal<
    Json<paths["/api/books"]["post"]["responses"][201]>,
    Simplify<EndpointCallOutput<typeof createBook>>
  >
>;

export type LoginOutputMatches = Assert<
  Equal<
    Json<paths["/api/login"]["post"]["responses"][200]>,
    Simplify<EndpointCallOutput<typeof login>>
  >
>;

export type MeOutputMatches = Assert<
  Equal<Json<paths["/api/me"]["get"]["responses"][200]>, Simplify<EndpointCallOutput<typeof me>>>
>;

export type HealthOutputMatches = Assert<
  Equal<
    Json<paths["/api/health"]["get"]["responses"][200]>,
    Simplify<EndpointCallOutput<typeof health>>
  >
>;

export type CreateBodyMatches = Assert<
  Equal<
    paths["/api/books"]["post"]["requestBody"]["content"]["application/json"],
    Simplify<EndpointCallInput<typeof createBook>["body"]>
  >
>;

export type LoginBodyMatches = Assert<
  Equal<
    paths["/api/login"]["post"]["requestBody"]["content"]["application/json"],
    Simplify<EndpointCallInput<typeof login>["body"]>
  >
>;

export type ListQueryMatches = Assert<
  Equal<
    NonNullable<paths["/api/books"]["get"]["parameters"]["query"]>,
    {
      finished?: boolean;
      genre?: "essay" | "fiction" | "poetry";
      minPages?: number;
      q?: string;
      tags?: string[];
    }
  >
>;

export type DetailParamsMatch = Assert<
  Equal<
    paths["/api/books/{slug}"]["get"]["parameters"]["path"],
    Simplify<EndpointCallInput<typeof bookDetail>["params"]>
  >
>;

export type CsrfHeaderMatches = Assert<
  Equal<paths["/api/books"]["post"]["parameters"]["header"], { "x-csrf-token": string }>
>;

export type CreateResponseStatuses = Assert<
  Equal<
    keyof paths["/api/books"]["post"]["responses"],
    201 | 400 | 401 | 403 | 404 | 413 | 415 | 500
  >
>;

export type ValidationErrorMatches = Assert<
  Equal<
    Json<paths["/api/books"]["get"]["responses"][400]>,
    {
      error: "validation_failed";
      issues: {
        code: string;
        message: string;
        params?: { [key: string]: string | number | boolean | string[] };
        path: (string | number)[];
      }[];
    }
  >
>;

export type NotFoundErrorMatches = Assert<
  Equal<Json<paths["/api/books"]["get"]["responses"][404]>, { error: "not_found" }>
>;
