import type { ApiClient, ApiClientOptions } from "./api-client.ts";
import { isDeclaredApiError } from "./api-error.ts";
import type { ApiRouteData } from "./api-routes.ts";
import type { SignInFormOptions, SignInFormState } from "./auth.ts";
import {
  createFormControls,
  type FormControls,
  type FormFieldType,
  type FormFieldTypesOf,
  type FormParamsOf,
  type FormValuesOf,
} from "./form.ts";

export * from "./client-shared.ts";
export type {
  ApiClient,
  ApiClientOptions,
  ApiEventHandlers,
  ApiEventSource,
  ApiFetch,
  ApiRouteData,
  ApiSubscription,
} from "./api-client.ts";
export type { SignInFormOptions, SignInFormState, SignInMessages } from "./auth.ts";

const noop = (): void => undefined;

function browserOnly(name: string): Error {
  return new Error(`${name} is available in the browser and cannot run during server rendering`);
}

export function createApiClient<
  Endpoints extends Record<string, unknown> = Record<string, unknown>,
>(routes: readonly ApiRouteData[], options: ApiClientOptions = {}): ApiClient<Endpoints> {
  const byKey = new Map<string, ApiRouteData>();
  for (const route of routes) {
    if (byKey.has(route.key)) {
      throw new Error(`duplicate endpoint key "${route.key}": endpoint keys are unique`);
    }
    byKey.set(route.key, route);
  }
  const routeFor = (key: string): ApiRouteData => {
    const route = byKey.get(key);
    if (route === undefined) {
      throw new Error(
        `unknown endpoint key "${key}": declared endpoint keys are ${[...byKey.keys()].join(", ")}`,
      );
    }
    return route;
  };
  return {
    form<Key extends keyof Endpoints & string>(
      key: Key,
    ): FormControls<
      FormValuesOf<Endpoints[Key]>,
      FormFieldTypesOf<Endpoints[Key]>,
      FormParamsOf<Endpoints[Key]>
    > {
      const route = routeFor(key);
      if (route.webhook === true) {
        throw new Error(
          `endpoint ${key} is a signed webhook endpoint: declare a separate endpoint for browser use`,
        );
      }
      if (route.formUnavailable === true) {
        throw new Error(
          `form controls are unavailable for ${key}: the endpoint body schema cannot be described`,
        );
      }
      const controls = createFormControls<
        FormValuesOf<Endpoints[Key]>,
        FormFieldTypesOf<Endpoints[Key]>,
        FormParamsOf<Endpoints[Key]>
      >({
        baseUrl: options.baseUrl,
        bodyFields: route.bodyFields,
        multipart: route.multipart,
        path: route.path,
      });
      return {
        attrs: controls.attrs,
        bind: (): (() => void) => noop,
        fields: controls.fields,
      };
    },
    isDeclaredError(key, error): error is never {
      routeFor(key);
      return isDeclaredApiError(error) && error.key === key;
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
}

export function navigate(): never {
  throw browserOnly("navigate");
}

export function useSignInForm<
  Values,
  Output,
  Types = Record<string, FormFieldType>,
  Params = never,
>(
  form: FormControls<Values, Types, Params>,
  _signIn: (values: Values) => Promise<Output>,
  _options: SignInFormOptions<Output>,
): SignInFormState<Values, Types, Params> {
  return {
    attrs: form.attrs,
    fields: form.fields,
    formRef: noop,
    message: "",
    signedIn: false,
    signingOut: false,
    signOut: async (): Promise<void> => {
      await Promise.resolve();
    },
  };
}
