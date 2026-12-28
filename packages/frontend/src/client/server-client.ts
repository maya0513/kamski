import {
  createApiClient as createBrowserApiClient,
  type ApiClient,
  type ApiClientOptions,
} from "./api-client.ts";
import type { ApiRouteData } from "./api-routes.ts";
import type { SignInFormOptions, SignInFormState } from "./auth.ts";
import type { FormControls, FormFieldType, FormFieldTypesOf, FormValuesOf } from "./form.ts";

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
  const client = createBrowserApiClient<Endpoints>(routes, options);
  return {
    form<Key extends keyof Endpoints & string>(
      key: Key,
    ): FormControls<FormValuesOf<Endpoints[Key]>, FormFieldTypesOf<Endpoints[Key]>> {
      const controls = client.form(key);
      return {
        bind: (): (() => void) => noop,
        fields: controls.fields,
      };
    },
    isDeclaredError: (key, error) => client.isDeclaredError(key, error),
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

export function useSignInForm<Values, Output, Types = Record<string, FormFieldType>>(
  form: FormControls<Values, Types>,
  _signIn: (values: Values) => Promise<Output>,
  _options: SignInFormOptions<Output>,
): SignInFormState<Values, Types> {
  return {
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
