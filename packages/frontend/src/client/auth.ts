import { useEffect, useRef, useState } from "preact/hooks";
import { clearCsrfToken } from "./api-client.ts";
import { readCsrfToken } from "./csrf-cookie.ts";
import type { FormControls, FormFieldType } from "./form.ts";

export interface SignInMessages<Output> {
  signedIn(output: Output): string;
  signedOut?: (() => string) | undefined;
  signInFailed?: ((error: unknown) => string) | undefined;
  signOutFailed?: ((error: unknown) => string) | undefined;
}

export interface SignInFormOptions<Output> {
  csrfCookieName?: string | undefined;
  messages: SignInMessages<Output>;
  next?: string | undefined;
  replace?: boolean | undefined;
  signOut?: (() => Promise<unknown>) | undefined;
}

export type SignInFormRef = (element: HTMLFormElement | null) => void;

export interface SignInFormState<Values, Types = Record<string, FormFieldType>, Params = never> {
  attrs: FormControls<Values, Types, Params>["attrs"];
  fields: FormControls<Values, Types, Params>["fields"];
  formRef: SignInFormRef;
  message: string;
  signedIn: boolean;
  signingOut: boolean;
  signOut(): Promise<void>;
}

function safeNext(next: string | undefined): string | undefined {
  if (next === undefined || !next.startsWith("/") || next.startsWith("//")) {
    return undefined;
  }
  return next;
}

export function useSignInForm<
  Values,
  Output,
  Types = Record<string, FormFieldType>,
  Params = never,
>(
  form: FormControls<Values, Types, Params>,
  signIn: (values: Values) => Promise<Output>,
  options: SignInFormOptions<Output>,
): SignInFormState<Values, Types, Params> {
  const [message, setMessage] = useState(""),
    [signedIn, setSignedIn] = useState(() => readCsrfToken(options.csrfCookieName) !== null),
    [signingOut, setSigningOut] = useState(false),
    formElement = useRef<HTMLFormElement | null>(null),
    signingOutRef = useRef(false);
  useEffect(() => {
    const element = formElement.current,
      cleanup =
        element === null
          ? undefined
          : form.bind(element, {
              onError: (error) => {
                setMessage(
                  options.messages.signInFailed?.(error) ??
                    "Sign in failed. Check your email and password.",
                );
              },
              onSubmit: async (values) => {
                const output = await signIn(values);
                setSignedIn(true);
                setMessage(options.messages.signedIn(output));
                const next = safeNext(options.next);
                if (next !== undefined) {
                  const event = new CustomEvent("kamski:navigate", {
                    cancelable: true,
                    detail: { replace: options.replace === true, url: next },
                  });
                  if (globalThis.dispatchEvent(event)) {
                    if (options.replace === true) {
                      location.replace(next);
                    } else {
                      location.assign(next);
                    }
                  }
                }
              },
            });
    return cleanup;
  }, [form]);
  return {
    attrs: form.attrs,
    fields: form.fields,
    formRef: (element): void => {
      formElement.current = element;
    },
    message,
    signedIn,
    signingOut,
    signOut: async (): Promise<void> => {
      if (options.signOut === undefined || signingOutRef.current) {
        return;
      }
      signingOutRef.current = true;
      setSigningOut(true);
      try {
        await options.signOut();
        setSignedIn(false);
        setMessage(options.messages.signedOut?.() ?? "Signed out.");
      } catch (error) {
        clearCsrfToken(options.csrfCookieName);
        setSignedIn(false);
        setMessage(
          options.messages.signOutFailed?.(error) ??
            "Sign out failed on the server, but the local token was cleared.",
        );
      } finally {
        signingOutRef.current = false;
        setSigningOut(false);
      }
    },
  };
}
