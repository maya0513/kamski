import type { NoContentOutput } from "@kamski-js/core";
import type { FileValueBrand } from "@kamski-js/validation";
import type { DeclaredApiError } from "./api-error.ts";

export type SchemaInput<S> =
  NonNullable<S> extends { readonly _input?: infer Input } ? Exclude<Input, undefined> : never;
export type SchemaOutput<S> =
  NonNullable<S> extends { readonly _output?: infer Output } ? Exclude<Output, undefined> : never;

type TypesOf<Endpoint> = Endpoint extends { readonly __types?: infer Types } ? Types : never;

type InputSpecOf<Endpoint> = TypesOf<Endpoint> extends { input: infer Input } ? Input : never;

type BodySchemaOf<Spec> = Spec extends { body: infer Body }
  ? Body extends { readonly kamskiMultipart: true; readonly schema: infer Schema }
    ? Schema
    : Body
  : never;

type IsUnknown<Value> = [Value] extends [unknown]
  ? [unknown] extends [Value]
    ? true
    : false
  : false;

type Position<Spec, Key extends string> = string extends keyof Spec
  ? Record<never, never>
  : Key extends keyof Spec
    ? [
        IsUnknown<Key extends "body" ? SchemaInput<BodySchemaOf<Spec>> : SchemaInput<Spec[Key]>>,
      ] extends [true]
      ? Record<never, never>
      : Key extends "query" | "headers"
        ? Record<never, never> extends SchemaInput<Spec[Key]>
          ? Partial<Record<Key, SchemaInput<Spec[Key]>>>
          : Record<Key, SchemaInput<Spec[Key]>>
        : Record<Key, Key extends "body" ? SchemaInput<BodySchemaOf<Spec>> : SchemaInput<Spec[Key]>>
    : Record<never, never>;

type IdempotencyInput<Endpoint> =
  TypesOf<Endpoint> extends { idempotency: true }
    ? { idempotencyKey?: string }
    : Record<never, never>;

type Simplify<T> = { [Key in keyof T]: T[Key] };

export type ApiCallInput<Endpoint> = [TypesOf<Endpoint>] extends [never]
  ? Record<never, never>
  : Simplify<
      Position<InputSpecOf<Endpoint>, "params"> &
        Position<InputSpecOf<Endpoint>, "body"> &
        Position<InputSpecOf<Endpoint>, "query"> &
        Position<InputSpecOf<Endpoint>, "headers"> &
        IdempotencyInput<Endpoint>
    >;

type OutputOf<Endpoint> = TypesOf<Endpoint> extends { output: infer Output } ? Output : unknown;

export type ApiCallOutput<Endpoint> =
  OutputOf<Endpoint> extends NoContentOutput
    ? undefined
    : OutputOf<Endpoint> extends { readonly contentType: "text/event-stream" }
      ? never
      : OutputOf<Endpoint> extends { readonly messages: unknown; readonly receive: unknown }
        ? never
        : OutputOf<Endpoint>;

type HeaderValue<Declaration> = Declaration extends { required: true }
  ? string
  : string | undefined;

type DeclaredHeaders<Declarations> = {
  [Name in keyof Declarations as Lowercase<Name & string>]: HeaderValue<Declarations[Name]>;
};

type WithReplay<Endpoint, Headers> =
  TypesOf<Endpoint> extends { idempotency: true }
    ? Headers & { "idempotency-replayed"?: "true" }
    : Headers;

export type ApiCallHeaders<Endpoint> =
  TypesOf<Endpoint> extends {
    responseHeaders: infer Declarations;
  }
    ? [keyof Declarations] extends [never]
      ? WithReplay<Endpoint, Record<string, string | undefined>>
      : WithReplay<Endpoint, DeclaredHeaders<Declarations>>
    : WithReplay<Endpoint, Record<string, string | undefined>>;

export interface ApiCallResult<Endpoint> {
  body: ApiCallOutput<Endpoint>;
  headers: ApiCallHeaders<Endpoint>;
}

type ErrorBody<Declaration, Endpoint> =
  TypesOf<Endpoint> extends { method: "HEAD" }
    ? null
    : Declaration extends { readonly contentTypes: readonly string[] }
      ? string
      : Declaration extends { schema: infer Schema }
        ? SchemaOutput<Schema>
        : SchemaOutput<Declaration>;

type ErrorHeaders<Declaration, Endpoint> = Declaration extends { headers: infer Declarations }
  ? WithReplay<Endpoint, DeclaredHeaders<Declarations>>
  : WithReplay<Endpoint, Record<string, string | undefined>>;

export type ApiCallErrors<Endpoint> =
  TypesOf<Endpoint> extends { errors: infer Errors }
    ? {
        [Status in keyof Errors]: DeclaredApiError<
          Status & number,
          ErrorBody<Errors[Status], Endpoint>,
          ErrorHeaders<Errors[Status], Endpoint>
        >;
      }[keyof Errors]
    : never;

export type ApiCallEvents<Endpoint> =
  OutputOf<Endpoint> extends {
    readonly events: infer Events;
  }
    ? { [Name in keyof Events]: SchemaOutput<Events[Name]> }
    : Record<never, never>;

export type ApiCallStreamError<Endpoint> =
  OutputOf<Endpoint> extends {
    readonly error: infer ErrorSchema;
  }
    ? SchemaOutput<ErrorSchema>
    : never;

export type ApiSocketReceive<Endpoint> =
  OutputOf<Endpoint> extends {
    readonly receive: infer Receive;
  }
    ? SchemaOutput<Receive>
    : never;

export type ApiSocketSend<Endpoint> =
  OutputOf<Endpoint> extends {
    readonly send: infer Send;
  }
    ? SchemaInput<Send>
    : never;

export type FormFieldType = "date" | "email" | "file" | "text";

export type FormParamsOf<Endpoint> = [InputSpecOf<Endpoint>] extends [{ params: infer Params }]
  ? SchemaInput<Params>
  : never;

type FormBodyOf<Endpoint> =
  InputSpecOf<Endpoint> extends { body: infer Body }
    ? Body extends { readonly kamskiMultipart: true; readonly schema: infer Schema }
      ? SchemaInput<Schema>
      : SchemaInput<Body>
    : never;

type FormValue<Value> = FileValueBrand extends keyof Value
  ? File
  : Value extends readonly (infer Item)[]
    ? FormValue<Item>[]
    : string;

type FormValuesForBody<Body> = [Body] extends [never]
  ? Record<string, never>
  : FileValueBrand extends keyof Body
    ? Record<string, never>
    : Body extends readonly unknown[]
      ? Record<string, never>
      : Body extends object
        ? { [Name in keyof Body]: FormValue<Body[Name]> }
        : Record<string, never>;

export type FormValuesOf<Endpoint> = FormValuesForBody<NonNullable<FormBodyOf<Endpoint>>>;

type FieldTypeOfDescription<Description> = [Description] extends [
  { readonly inner: infer Inner; readonly kind: "optional" },
]
  ? FieldTypeOfDescription<Inner>
  : [Description] extends [{ readonly item: infer Item; readonly kind: "array" }]
    ? FieldTypeOfDescription<Item>
    : [Description] extends [{ readonly format: "email"; readonly kind: "string" }]
      ? "email"
      : [Description] extends [{ readonly format: "date"; readonly kind: "string" }]
        ? "date"
        : [Description] extends [{ readonly kind: "file" }]
          ? "file"
          : "text";

export type FormFieldTypesOf<Endpoint> =
  BodySchemaOf<InputSpecOf<Endpoint>> extends {
    readonly description?: { readonly kind: "object"; readonly shape: infer Shape };
  }
    ? { [Name in keyof Shape]: FieldTypeOfDescription<Shape[Name]> }
    : Record<string, FormFieldType>;
