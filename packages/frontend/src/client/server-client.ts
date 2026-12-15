import { useRef, useState } from "preact/hooks";
import { DeclaredApiError } from "./api-error.ts";
import type { ApiClient } from "./api-client.ts";
import type { ApiCallErrors, ApiRouteData } from "./api-types.ts";
import type { SignInForm, SignInFormOptions } from "./auth.ts";
import type { FormControls, FormFieldBinding, FormFields, FormValuesOf } from "./form.ts";

export { SerializeError, SignalDeserializeError } from "../serializer-format.ts";
export {
  ApiError,
  DeclaredApiError,
  isUnauthorized,
  isValidationFailure,
  ValidationError,
  type UnauthorizedErrorBody,
  type ValidationFailureBody,
  type ValidationIssue,
} from "./api-error.ts";
export type { ApiClient } from "./api-client.ts";
export type {
  ApiBodyField,
  ApiCallErrors,
  ApiCallEvents,
  ApiCallInput,
  ApiCallOutput,
  ApiCallStreamError,
  ApiClientOptions,
  ApiEventSource,
  ApiEventSourceFactory,
  ApiFetch,
  ApiRequestInput,
  ApiRouteData,
  SseHandlersOf,
  SseListener,
  SseSubscription,
  ValidationMessages,
} from "./api-types.ts";
export type { NavigateOptions } from "./navigation-dom.ts";
export type {
  FormBindOptions,
  FormControls,
  FormFieldBinding,
  FormFields,
  FormFieldValue,
  FormValuesOf,
} from "./form.ts";
export type { SignInForm, SignInFormMessages, SignInFormOptions } from "./auth.ts";
export type { PageMessageKey, PageMessages } from "./page-messages.ts";
export {
  isSafeReturnPath,
  optionalReturnPath,
  safeReturnPath,
  signInPath,
  withReturnPath,
} from "@kamski-js/core";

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
  const fields: Record<string, FormFieldBinding> = {};
  if (route.bodyFields !== undefined) {
    for (const [name, field] of Object.entries(route.bodyFields)) {
      fields[name] = {
        errorFor: name,
        ...(field.kind === undefined ? {} : { kind: field.kind }),
        name,
      };
    }
  }
  return {
    bind: () => (): undefined => undefined,
    fields: fields as FormFields<Values>,
  };
}

export function createApiClient<Map>(routes: readonly ApiRouteData[]): ApiClient<Map> {
  const byKey = new Map<string, ApiRouteData>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(
        `duplicate endpoint key ${JSON.stringify(route.key)}: endpoint keys are unique, so each endpoint declares its own key`,
      );
    }
    byKey.set(route.key, route);
  }
  const routeFor = (key: string): ApiRouteData => {
    const route = byKey.get(key);
    if (route === undefined) {
      throw new Error(
        `unknown endpoint key ${JSON.stringify(key)}: declared endpoint keys are ${[...byKey.keys()].join(", ")}`,
      );
    }
    return route;
  };
  const client: ApiClient<Map> = {
    form: <K extends keyof Map & string>(key: K): FormControls<FormValuesOf<Map[K]>> => {
      const route = routeFor(key);
      if (route.formUnavailable === true) {
        throw new Error(
          `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
        );
      }
      return formControls<FormValuesOf<Map[K]>>(route);
    },
    isDeclaredError: <K extends keyof Map & string>(
      key: K,
      error: unknown,
    ): error is ApiCallErrors<Map[K]> => {
      routeFor(key);
      return error instanceof DeclaredApiError && error.key === key;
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
    fields: form.fields,
    formRef,
    message,
    signedIn,
    signingOut,
    signOut: async (): Promise<void> => {
      await Promise.resolve();
    },
  };
}
