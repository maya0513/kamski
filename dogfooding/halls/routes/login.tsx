import {
  definePage,
  safeReturnPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { useSignInForm } from "@kamski-js/frontend/client";
import { localizedPath, t, type Locale } from "#kamski/i18n";
import { apiClient } from "../lib/api.ts";
import { v } from "@kamski-js/validation";

const formControls = apiClient().form("POST /api/login");

export const page = definePage({
  searchParams: v.object({ next: v.optional(v.string()) }),
  load: ({
    locale,
    searchParams,
  }: ClientLoadContext<Locale, Record<never, never>, { next?: string }>) => ({
    locale,
    next: safeReturnPath(searchParams.next, localizedPath("/app/halls", locale)),
  }),
  render: "client",
  title: (props) => t(props.locale, "login"),
});

export default function Login(props: PageProps<typeof page>) {
  const locale = props.locale;
  const { attrs, fields, formRef, message } = useSignInForm(
    formControls,
    (values) => apiClient().request("POST /api/login", { body: values }),
    {
      messages: {
        signedIn: (output) => t(locale, "signedInAs", { name: output.body.name }),
        signInFailed: (error) =>
          apiClient().isDeclaredError("POST /api/login", error)
            ? t(locale, "loginFailed")
            : t(locale, "loadFailed"),
      },
      next: props.next,
      replace: true,
    },
  );
  return (
    <main>
      <h1>{t(locale, "login")}</h1>
      <form {...attrs} ref={formRef}>
        <label>
          {t(locale, "email")}
          <input autoComplete="email" name={fields.email.name} type={fields.email.type} />
        </label>
        <p data-kamski-error-for={fields.email.errorFor} />
        <label>
          {t(locale, "password")}
          <input autoComplete="current-password" name={fields.password.name} type="password" />
        </label>
        <p data-kamski-error-for={fields.password.errorFor} />
        <button type="submit">{t(locale, "login")}</button>
      </form>
      {message === "" ? null : <p role="status">{message}</p>}
    </main>
  );
}
