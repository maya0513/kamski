import type { ApiBodyField } from "./api-routes.ts";
import { buildUrl, parseRouteSegments } from "./api-url.ts";

export interface FormAttrs {
  action: string;
  enctype?: "multipart/form-data" | undefined;
  method: "post";
}

export type FormAttrsOf<Params> = [Params] extends [never]
  ? FormAttrs
  : [keyof Params] extends [never]
    ? FormAttrs
    : (params: Params) => FormAttrs;

export interface FormTarget {
  baseUrl?: string | undefined;
  bodyFields?: Record<string, ApiBodyField> | undefined;
  multipart?: boolean | undefined;
  path: string;
}

export function formAttrs<Params>(target: FormTarget): FormAttrsOf<Params> {
  const attrsFor = (params?: Record<string, unknown>): FormAttrs => ({
      action: buildUrl(target.baseUrl, target.path, { params }),
      ...(target.multipart === true ? { enctype: "multipart/form-data" as const } : {}),
      method: "post",
    }),
    hasParams = parseRouteSegments(target.path).some((segment) => segment.kind !== "literal");
  return (hasParams ? attrsFor : attrsFor()) as FormAttrsOf<Params>;
}
