import { isRecord } from "../config-helpers.ts";

export interface ApiHeaderDeclaration {
  name: string;
  required?: boolean | undefined;
}

export interface ApiBodyField {
  array?: boolean | undefined;
  format?: string | undefined;
  kind?: string | undefined;
  required?: boolean | undefined;
}

export interface ApiRouteData {
  bodyFields?: Record<string, ApiBodyField> | undefined;
  cors?: { credentials: boolean } | undefined;
  errorHeaders?: Record<number, ApiHeaderDeclaration[]> | undefined;
  errorStatuses?: number[] | undefined;
  formUnavailable?: boolean | undefined;
  idempotency?: boolean | undefined;
  key: string;
  method: string;
  multipart?: boolean | undefined;
  noContent?: boolean | undefined;
  path: string;
  rawErrorStatuses?: number[] | undefined;
  responseHeaders?: ApiHeaderDeclaration[] | undefined;
  socket?: boolean | undefined;
  sse?: boolean | undefined;
  transport?: readonly string[] | undefined;
  webhook?: boolean | undefined;
}

export interface EndpointDeclarationData {
  body: { description: unknown; kind: string };
  cors: {
    credentials: boolean;
    exposeHeaders?: readonly string[] | undefined;
    maxAge?: number | null | undefined;
    origins?: readonly string[] | undefined;
  } | null;
  errors: { description: unknown; headers: unknown; status: number }[];
  idempotency: unknown;
  method: string;
  output: { kind: string };
  path: string;
  responseHeaders: Record<string, { required: boolean }>;
  transport?: readonly string[] | undefined;
  webhook: unknown;
}

function headerList(value: unknown): ApiHeaderDeclaration[] {
  if (!isRecord(value)) {
    return [];
  }
  return Object.entries(value).map(([name, declaration]) => ({
    name,
    required: isRecord(declaration) && declaration.required === true,
  }));
}

function fieldOf(description: unknown): ApiBodyField | null {
  if (!isRecord(description) || typeof description.kind !== "string") {
    return null;
  }
  if (description.kind === "optional") {
    const inner = fieldOf(description.inner);
    return inner === null ? null : { ...inner, required: false };
  }
  if (description.kind === "array") {
    const inner = fieldOf(description.item);
    return inner === null ? null : { ...inner, array: true, required: true };
  }
  const field: ApiBodyField = { kind: description.kind, required: true };
  if (typeof description.format === "string") {
    field.format = description.format;
  }
  return field;
}

function bodyFieldsOf(description: unknown): Record<string, ApiBodyField> | null {
  if (!isRecord(description) || description.kind !== "object" || !isRecord(description.shape)) {
    return null;
  }
  const fields: Record<string, ApiBodyField> = {};
  for (const [name, fieldDescription] of Object.entries(description.shape)) {
    const field = fieldOf(fieldDescription);
    if (field === null) {
      return null;
    }
    Object.defineProperty(fields, name, {
      configurable: true,
      enumerable: true,
      value: field,
      writable: true,
    });
  }
  return fields;
}

function applyBodyDeclaration(route: ApiRouteData, declaration: EndpointDeclarationData): void {
  if (declaration.body.kind === "multipart") {
    route.multipart = true;
  }
  if (
    declaration.body.kind !== "none" &&
    declaration.body.description !== null &&
    declaration.body.description !== undefined
  ) {
    const fields = bodyFieldsOf(declaration.body.description);
    if (fields === null) {
      route.formUnavailable = true;
    } else {
      route.bodyFields = fields;
    }
  }
}

function applyRouteFlags(route: ApiRouteData, declaration: EndpointDeclarationData): void {
  if (declaration.idempotency !== null && declaration.idempotency !== undefined) {
    route.idempotency = true;
  }
  if (declaration.output.kind === "no-content") {
    route.noContent = true;
  }
  if (declaration.output.kind === "sse") {
    route.sse = true;
  }
  if (declaration.output.kind === "socket") {
    route.socket = true;
  }
  if (declaration.webhook !== null && declaration.webhook !== undefined) {
    route.webhook = true;
  }
  if (declaration.cors !== null) {
    route.cors = { credentials: declaration.cors.credentials };
  }
  if (declaration.transport !== undefined) {
    route.transport = [...declaration.transport];
  }
}

function applyErrorDeclaration(route: ApiRouteData, declaration: EndpointDeclarationData): void {
  if (declaration.errors.length === 0) {
    return;
  }
  route.errorStatuses = declaration.errors.map((error) => error.status);
  const raw = declaration.errors
    .filter((error) => isRecord(error.description) && error.description.kind === "raw")
    .map((error) => error.status);
  if (raw.length > 0) {
    route.rawErrorStatuses = raw;
  }
  const errorHeaders: Record<number, ApiHeaderDeclaration[]> = {};
  for (const error of declaration.errors) {
    const headers = headerList(error.headers);
    if (headers.length > 0) {
      errorHeaders[error.status] = headers;
    }
  }
  if (Object.keys(errorHeaders).length > 0) {
    route.errorHeaders = errorHeaders;
  }
}

export function apiRouteDataFromDeclarations(
  declarations: readonly EndpointDeclarationData[],
): ApiRouteData[] {
  return declarations.map((declaration) => {
    const route: ApiRouteData = {
      key: `${declaration.method} ${declaration.path}`,
      method: declaration.method,
      path: declaration.path,
    };
    applyBodyDeclaration(route, declaration);
    applyRouteFlags(route, declaration);
    applyErrorDeclaration(route, declaration);
    const responseHeaders = headerList(declaration.responseHeaders);
    if (responseHeaders.length > 0) {
      route.responseHeaders = responseHeaders;
    }
    return route;
  });
}
