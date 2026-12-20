import { isSafeReturnPath } from "@kamski-js/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { clearCsrfToken, readCsrfToken } from "./api-client.ts";
import type { FormControls, FormFieldBinding, FormFields } from "./form.ts";
import { navigate } from "./navigation.ts";

export interface SignInFormMessages<Output> {
  signedIn(output: Output): string;
  signedOut?: string;
  signInFailed?(error: unknown): string;
  signOutFailed?: string;
}

export interface SignInFormOptions<Output> {
  csrfCookieName?: string;
  messages: SignInFormMessages<Output>;
  next?: string | undefined;
  replace?: boolean;
  signOut?(): Promise<unknown>;
}

export interface SignInForm<Values> {
  fields: FormFields<Values> &
    ("email" extends keyof Values ? { readonly email: FormFieldBinding<"email"> } : unknown);
  formRef: { current: HTMLFormElement | null };
  message: string;
  signedIn: boolean;
  signingOut: boolean;
  signOut(): Promise<void>;
}

export function useSignInForm<Values, Output>(
  form: FormControls<Values>,
  signIn: (values: Values) => Promise<Output>,
  options: SignInFormOptions<Output>,
): SignInForm<Values> {
  const formRef = useRef<HTMLFormElement>(null),
    latest = useRef(options),
    signingOutRef = useRef(false),
    [message, setMessage] = useState(""),
    [signedIn, setSignedIn] = useState(() => readCsrfToken(options.csrfCookieName) !== null),
    [signingOut, setSigningOut] = useState(false);
  latest.current = options;
  useEffect(
    () =>
      form.bind(formRef.current, {
        onError: (error) => {
          setMessage(
            latest.current.messages.signInFailed?.(error) ??
              "Sign in failed. Check your email and password.",
          );
        },
        onSubmit: async (values) => {
          const { current } = latest,
            output = await signIn(values);
          setSignedIn(true);
          setMessage(current.messages.signedIn(output));
          if (isSafeReturnPath(current.next)) {
            navigate(current.next, { replace: current.replace === true });
          }
        },
      }),
    [form],
  );
  const signOut = async (): Promise<void> => {
    const { current } = latest;
    if (current.signOut === undefined || signingOutRef.current) {
      return;
    }
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await current.signOut();
      setSignedIn(false);
      setMessage(current.messages.signedOut ?? "Signed out.");
    } catch {
      clearCsrfToken(current.csrfCookieName);
      setSignedIn(false);
      setMessage(
        current.messages.signOutFailed ??
          "Sign out failed on the server; your local token was cleared anyway.",
      );
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  };
  return {
    fields: form.fields as SignInForm<Values>["fields"],
    formRef,
    message,
    signedIn,
    signingOut,
    signOut,
  };
}
