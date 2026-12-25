import { useRef, useState } from "preact/hooks";
import type { ApiClient } from "./api-client.ts";
import type { ApiCallErrors, ApiRouteData } from "./api-types.ts";
import type { SignInForm, SignInFormOptions } from "./auth.ts";
import type { FormControls, FormFieldBinding, FormFields, FormValuesOf } from "./form.ts";
import {
  assertFormControlsAvailable,
  indexApiRoutes,
  isDeclaredErrorForKey,
} from "./api-routes.ts";

export * from "./client-shared.ts";

function browserOnly(name: string): Error {
  return new Error(`${name} is available in the browser and cannot run during server rendering`);
}

export function readCsrfToken(): null {
  return null;
}

export const clearCsrfToken = (): undefined => undefined;

export function navigate(): never {
  throw browserOnly("navigate");
}

function formControls<Values>(route: ApiRouteData): FormControls<Values> {
  const fields: Record<string, FormFieldBinding> = Object.create(null) as Record<
    string,
    FormFieldBinding
  >;
  if (route.bodyFields !== undefined) {
    for (const [name, field] of Object.entries(route.bodyFields)) {
      fields[name] = {
        errorFor: name,
        ...(field.kind === undefined ? {} : { kind: field.kind }),
        name,
        type: field.format === "email" || field.format === "date" ? field.format : "text",
      };
    }
  }
  return {
    bind: () => (): undefined => undefined,
    fields: fields as FormFields<Values>,
  };
}

export function createApiClient<Map>(routes: readonly ApiRouteData[]): ApiClient<Map> {
  const routeFor = indexApiRoutes(routes, (route) => route);
  const client: ApiClient<Map> = {
    form: <K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>> => {
      const route = routeFor(key);
      assertFormControlsAvailable(route, key);
      return formControls<FormValuesOf<Map[K]>>(route);
    },
    isDeclaredError: <K extends keyof Map & string>(
      key: K,
      error: unknown,
    ): error is ApiCallErrors<Map[K]> => {
      routeFor(key);
      return isDeclaredErrorForKey(key, error);
    },
    request: async (): Promise<never> => {
      await Promise.resolve();
      throw browserOnly("client request");
    },
    socket: (): never => {
      throw browserOnly("client socket");
    },
    subscribe: (): never => {
      throw browserOnly("client subscribe");
    },
  };
  return client;
}

export function useSignInForm<Values, Output>(
  form: FormControls<Values>,
  _signIn: (values: Values) => Promise<Output>,
  _options: SignInFormOptions<Output>,
): SignInForm<Values> {
  const formRef = useRef<HTMLFormElement>(null);
  const [message] = useState("");
  const [signedIn] = useState(false);
  const [signingOut] = useState(false);
  return {
    fields: form.fields as SignInForm<Values>["fields"],
    formRef,
    message,
    signedIn,
    signingOut,
    signOut: async (): Promise<void> => {
      await Promise.resolve();
    },
  };
}
